import InfoForm from "../_components/InfoForm";

export default async function EditInfoItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InfoForm id={id} />;
}
