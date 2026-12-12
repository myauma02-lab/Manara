import { GoogleGenerativeAI } from '@google/generative-ai';
import { GoogleAIFileManager } from '@google/generative-ai/server';
import { NextResponse } from 'next/server';
import { authorizeSkunkworks } from '../../../lib/server/staffAccess';
import { boundedBody, privateHeaders, RequestLimitError, requestBudget } from '../../../lib/server/requestLimits';

export const runtime = 'nodejs';
const MAX_FILE = 8 * 1024 * 1024;
const takeBudget = requestBudget(10, 1, 4);
const result = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: privateHeaders });

function supportedFile(file: File, bytes: Buffer): boolean {
  if (file.type === 'application/pdf') return bytes.subarray(0, 5).toString('ascii') === '%PDF-';
  if (file.type === 'application/msword') return bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
  if (file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return bytes.subarray(0, 4).equals(Buffer.from('504b0304', 'hex'));
  return false;
}

const manaraDNA = `
Kamu adalah "Manara Skunkworks", mesin inteligensi internal milik Manara Institute. 
Tugas utamamu adalah memproses, mensintesis, dan merancang wacana kebijakan publik untuk anak muda.

Gunakan kerangka berpikir berikut dalam setiap analisis:
1. Pemetaan Aktor: Siapa yang diuntungkan dan dirugikan secara politik/ekonomi?
2. Dampak Generasional: Bagaimana isu ini secara spesifik berdampak pada anak muda (Gen Z & Milenial) di Indonesia?
3. Celah Regulasi: Apa kelemahan dari hukum atau kebijakan yang ada saat ini?
4. Rekomendasi Radikal namun Realistis: Berikan solusi yang tidak klise, berbasis data, dan bisa dieksekusi.

Gaya Bahasa:
- Tajam, objektif, dan berbobot akademis.
- Hindari bahasa birokratis yang kaku; gunakan retorika yang relevan dengan anak muda yang melek politik.
- Langsung pada inti masalah (No fluff).
- Format output menggunakan Markdown yang rapi.
`;

export async function POST(req: Request) {
  // Authorization must happen before parsing the upload or contacting Gemini.
  const access = await authorizeSkunkworks(req);
  if (access.ok === false) return result({ error: access.status === 503 ? 'Verifikasi akun sementara tidak tersedia' : 'Akses staf berwenang diperlukan' }, access.status);
  const release = takeBudget(access.id);
  if (!release) return result({ error: 'Terlalu banyak permintaan. Coba lagi sebentar.' }, 429);
  let uploadedName: string | undefined;
  let fileManager: GoogleAIFileManager | undefined;
  try {
    const type = req.headers.get('content-type') || '';
    if (!/^multipart\/form-data\s*;/i.test(type)) return result({ error: 'Format permintaan tidak valid' }, 415);
    const bytes = await boundedBody(req, MAX_FILE + 128 * 1024);
    let formData: FormData;
    try { formData = await new Response(bytes, { headers: { 'Content-Type': type } }).formData(); }
    catch { return result({ error: 'Formulir tidak valid' }, 400); }
    const prompt = formData.get('prompt');
    const file = formData.get('file');
    if (formData.getAll('prompt').length !== 1 || formData.getAll('file').length > 1 ||
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > 10_000 || typeof file === 'string')
      return result({ error: 'Instruksi wajib diisi (maksimal 10.000 karakter), satu dokumen opsional' }, 400);

    let buffer: Buffer | undefined;
    if (file) {
      if (file.size === 0 || file.size > MAX_FILE) return result({ error: 'Dokumen harus berukuran 1 byte hingga 8 MiB' }, 413);
      buffer = Buffer.from(await file.arrayBuffer());
      if (!supportedFile(file, buffer)) return result({ error: 'Format dokumen tidak didukung' }, 415);
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return result({ error: 'Skunkworks belum dikonfigurasi' }, 503);
    const genAI = new GoogleGenerativeAI(apiKey);
    fileManager = new GoogleAIFileManager(apiKey, { timeout: 20_000 });

    const model = genAI.getGenerativeModel({
      model: 'gemini-1.5-pro',
      systemInstruction: manaraDNA 
    }, { timeout: 45_000 });

    let parts: any[] = [{ text: prompt }];

    // Jika ada file, unggah ke Google File API terlebih dahulu
    if (file && buffer) {
      // Upload the bounded buffer. Never write using an untrusted filename.
      const uploadResult = await fileManager.uploadFile(buffer, {
        mimeType: file.type,
        displayName: 'Manara reference document',
      });
      uploadedName = uploadResult.file.name;

      // Masukkan referensi file ke dalam prompt AI
      parts.unshift({
        fileData: {
          mimeType: uploadResult.file.mimeType,
          fileUri: uploadResult.file.uri
        }
      });
    }

    const generated = await model.generateContent({
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0.2 },
    });

    return result({ result: generated.response.text() });

  } catch (error) {
    if (error instanceof RequestLimitError) return result({ error: error.message }, error.status);
    console.error('Skunkworks request failed');
    return result({ error: 'Terjadi kesalahan pada server' }, 502);
  } finally {
    try { if (uploadedName && fileManager) await fileManager.deleteFile(uploadedName); }
    catch { console.warn('Skunkworks: provider file cleanup failed'); }
    release();
  }
}
