import { redirect } from "next/navigation";

export default function NewResearchPage() {
  redirect("/admin/publikasi/new?format=RESEARCH_PAPER");
}
