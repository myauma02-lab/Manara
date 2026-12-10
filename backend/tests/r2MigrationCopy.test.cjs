const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { PutObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { makePlan, sourceUrl, identify, createOrVerify, inventory, downloadSource, verifyDownload } =
  require("./r2MigrationCopy.cjs");

const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=", "base64");
const url = "https://res.cloudinary.com/test/image/upload/v1/image.png";
const ref = { table: "founders", id:"one", field:"photo",oldUrl:url,access:"public",namespace:"founders",kind:"image",status:null };

test("only reviewed Cloudinary HTTPS delivery URLs accepted", () => {
  assert.equal(sourceUrl(url),url);
  assert.throws(()=>sourceUrl("https://other.cloudinary.com/test/image/upload/a.png"));
  assert.throws(()=>sourceUrl("http://res.cloudinary.com/test/image/upload/a.png"));
  assert.throws(()=>sourceUrl("https://res.cloudinary.com@elsewhere.test/test/image/upload/a.png"));
});

test("group duplicate references without exposing a private URL publicly", () => {
  const plan = makePlan([ref,{...ref,table:"fellows",id:"two",namespace:"fellows"}],
    {references:2,unique:1,public:1,private:0});
  assert.equal(plan.objects[0].references.length,2);
  assert.throws(()=>makePlan([ref,{...ref,id:"two",access:"private"}]));
  assert.throws(()=>makePlan([ref,{...ref,id:"two",oldUrl:url+"?different=1"}],{references:1,unique:1,public:1,private:0}));
});

test("read-only snapshot rejects unreviewed Cloudinary columns", async () => {
  let readonly = false;
  let mismatch = false;
  const tx = {
    $executeRawUnsafe: async sql => { assert.equal(sql,"SET TRANSACTION READ ONLY"); readonly=true; },
    $queryRaw: async sql => {
      assert.ok(readonly);
      return sql[0].includes("current_database") ? [{db:"postgres",role:"manara_app",ro:"on"}] : [{table_name:"founders",column_name:"photo"}];
    },
    $queryRawUnsafe: async sql => {
      assert.match(sql,/^SELECT/);
      return [{t:"founders",f:"photo",n:mismatch?2:1}];
    },
    application:{findMany:async()=>[]}, founder:{findMany:async()=>[{id:"one",photo:url}]},
    fellow:{findMany:async()=>[]}, siteSetting:{findMany:async()=>[]}, infoItem:{findMany:async()=>[]},
    publication:{findMany:async()=>[]},publicationVersion:{findMany:async()=>[]},
  };
  const db = {$transaction:async (fn,opts)=>{assert.equal(opts.isolationLevel,"RepeatableRead");return fn(tx);}};
  assert.deepEqual(await inventory(db),[ref]);
  mismatch = true;
  await assert.rejects(()=>inventory(db),{code:"UNREVIEWED_CLOUDINARY_REFERENCES"});
});

test("stream and verify delivery bytes, and refuse destination checksum mismatch", async () => {
  const dir = await mkdtemp(join(tmpdir(),"manara-copy-test-"));
  const oldFetch = global.fetch;
  try {
    global.fetch = async () => new Response(image,{headers:{"Content-Type":"image/png"}});
    const file = join(dir,"payload");
    const result = await downloadSource(url,file);
    assert.equal(result.hash,createHash("sha256").update(image).digest("hex"));
    const info = await identify(file,"image",result.sourceMime,url);
    assert.equal(info.mime,"image/png");
    assert.equal(info.ratio,1);
    await verifyDownload(url,{...result,...info});
    await assert.rejects(()=>verifyDownload(url,{...result,...info,hash:"wrong"}),{code:"DESTINATION_CHECKSUM_MISMATCH"});
    await assert.rejects(()=>identify(file,"pdf",result.sourceMime,url),{code:"SOURCE_DOCUMENT_FORMAT_INVALID"});
  } finally {
    global.fetch=oldFetch;
    await rm(dir,{recursive:true,force:true});
  }
});

test("conditional PUT never overwrites and rejects mismatched existing object",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"manara-copy-test-"));
  try {
    const path=join(dir,"payload");
    await writeFile(path,image);
    const object={hash:createHash("sha256").update(image).digest("hex"),size:image.length,mime:"image/png",access:"public",kind:"image"};
    let attempted=0, wrong=false;
    const client={send:async command=>{
      if(command instanceof PutObjectCommand){
        assert.equal(command.input.IfNoneMatch,"*");
        attempted++;
        for await(const _ of command.input.Body){}
        if(attempted>1) throw Object.assign(new Error("already exists"),{$metadata:{httpStatusCode:412}});
        return {};
      }
      assert.ok(command instanceof HeadObjectCommand);
      return {ContentLength:image.length,ContentType:"image/png",Metadata:{sha256:wrong?"bad":object.hash}};
    }};
    await createOrVerify(client,"public-test","legacy/test.png",path,object);
    await createOrVerify(client,"public-test","legacy/test.png",path,object);
    wrong=true;
    await assert.rejects(()=>createOrVerify(client,"public-test","legacy/test.png",path,object),{code:"DESTINATION_OBJECT_CONFLICT"});
  } finally {await rm(dir,{recursive:true,force:true});}
});
