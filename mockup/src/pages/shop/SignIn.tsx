import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Logo, LangCurrencySwitcher } from "@/layouts/ShopLayout"
import { useApp } from "@/lib/store"

export default function SignIn() {
  const { t, setSignedIn } = useApp()
  const nav = useNavigate()
  const [step, setStep] = useState<"id" | "otp">("id")
  const [id, setId] = useState("")
  const [code, setCode] = useState("")
  const done = () => { setSignedIn(true); toast.success(t("Welcome back, Ali", "خوش آمدید، علی")); nav("/shop") }
  return (
    <div className="flex min-h-screen flex-col bg-surface-50">
      <header className="flex items-center justify-between px-4 py-3"><Logo /><LangCurrencySwitcher /></header>
      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-sm gap-4 p-6">
          <div>
            <h1 className="text-xl font-semibold">{t("Sign in or create account", "ورود یا ثبت‌نام")}</h1>
            <p className="text-sm text-ink-600">{t("Send groceries home, from anywhere.", "از هر کجا برای خانواده خواربار بفرستید.")}</p>
          </div>
          {step === "id" ? <>
            <Button variant="outline" className="w-full" onClick={done}>🇬 {t("Continue with Google", "ادامه با گوگل")}</Button>
            <Button variant="outline" className="w-full" onClick={done}>🍎 {t("Continue with Apple", "ادامه با اپل")}</Button>
            <div className="flex items-center gap-2 text-xs text-ink-400"><span className="h-px flex-1 bg-line-200" />{t("or", "یا")}<span className="h-px flex-1 bg-line-200" /></div>
            <Input value={id} onChange={(e) => setId(e.target.value)} placeholder={t("Email or phone", "ایمیل یا تلفن")} />
            <Button disabled={!id.trim()} onClick={() => { setStep("otp"); toast(t("Code sent (use any 6 digits)", "کد ارسال شد (هر ۶ رقم)")) }}>{t("Send code", "ارسال کد")}</Button>
          </> : <>
            <p className="text-sm text-ink-600">{t("Enter the 6-digit code sent to", "کد ۶ رقمی ارسال‌شده به")} <b className="text-ink-900">{id}</b></p>
            <div dir="ltr" className="flex justify-center">
              <InputOTP maxLength={6} value={code} onChange={setCode}>
                <InputOTPGroup>{[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}</InputOTPGroup>
              </InputOTP>
            </div>
            <Button disabled={code.length < 6} onClick={done}>{t("Verify and continue", "تأیید و ادامه")}</Button>
            <div className="flex justify-between text-sm"><button className="text-brand-600" onClick={() => toast(t("New code sent", "کد جدید ارسال شد"))}>{t("Resend code", "ارسال مجدد")}</button><button className="text-ink-600" onClick={() => { setStep("id"); setCode("") }}>{t("Change", "تغییر")}</button></div>
          </>}
          <p className="text-center text-xs text-ink-400">{t("By continuing you agree to the Terms and Privacy Policy.", "با ادامه، شرایط و حریم خصوصی را می‌پذیرید.")}</p>
        </Card>
      </main>
    </div>
  )
}
