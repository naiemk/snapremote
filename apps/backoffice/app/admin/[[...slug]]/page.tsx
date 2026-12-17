import { AreaPage } from "../../../components/placeholder"

export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  return <AreaPage area="admin" slug={(await params).slug} />
}
