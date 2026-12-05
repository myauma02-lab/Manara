import InfoForm from "../_components/InfoForm";

export default async function NewInfoItemPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  return <InfoForm initialType={type === "AWARD" ? "AWARD" : "NEWS"} />;
}
