import type { ComponentType } from "react"
import { HashRouter, Route, Routes } from "react-router-dom"
import { routes, type AppKey } from "@/routes"
import ShopLayout from "@/layouts/ShopLayout"
import AdminLayout from "@/layouts/AdminLayout"
import FulfillerLayout from "@/layouts/FulfillerLayout"
import Hub from "@/pages/Hub"
import { Direction } from "radix-ui"
import { useApp } from "@/lib/store"

const modules = import.meta.glob<{ default: ComponentType }>("./pages/**/*.tsx", { eager: true })
const page = (file: string) => {
  const C = modules[`./pages/${file}.tsx`]?.default
  return C ? <C /> : <div className="p-6">Missing page: {file}</div>
}

const layouts: Partial<Record<AppKey, ComponentType>> = { shop: ShopLayout, admin: AdminLayout, fulfiller: FulfillerLayout }

export default function App() {
  const { lang } = useApp()
  return (
    <Direction.DirectionProvider dir={lang === "fa" ? "rtl" : "ltr"}>
    <HashRouter>
      <Routes>
        <Route path="/" element={<Hub />} />
        {routes.filter((r) => r.chrome === false || !layouts[r.app]).map((r) => (
          <Route key={r.path} path={r.path} element={page(r.file)} />
        ))}
        {(Object.keys(layouts) as AppKey[]).map((app) => {
          const L = layouts[app]!
          return (
            <Route key={app} element={<L />}>
              {routes.filter((r) => r.app === app && r.chrome !== false).map((r) => (
                <Route key={r.path} path={r.path} element={page(r.file)} />
              ))}
            </Route>
          )
        })}
        <Route path="*" element={<Hub />} />
      </Routes>
    </HashRouter>
    </Direction.DirectionProvider>
  )
}
