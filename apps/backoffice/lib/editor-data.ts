import { CatalogApiError, api, hasToken, publicApiBase, type Category, type PriceList, type Product } from "./catalog-api"
import { getT } from "./locale"

export type EditorData = { product: Product | null; categories: Category[]; priceLists: PriceList[]; apiBase: string; fatal: string | null }

export async function editorData(id: string | null): Promise<EditorData> {
  const { t } = await getT()
  const empty = { product: null, categories: [], priceLists: [], apiBase: publicApiBase() }
  if (!hasToken()) return { ...empty, fatal: t("bo.catalog.needToken") }
  try {
    const [product, categories, priceLists] = await Promise.all([id ? api.getProduct(id) : Promise.resolve(null), api.listCategories(), api.listPriceLists()])
    return { product, categories, priceLists, apiBase: publicApiBase(), fatal: null }
  } catch (e) {
    if (e instanceof CatalogApiError && e.status === 404) return { ...empty, fatal: null }
    return { ...empty, fatal: e instanceof CatalogApiError ? e.message : t("bo.catalog.error") }
  }
}
