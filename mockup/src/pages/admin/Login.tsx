import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Pill } from "@/components/commerce"

export default function Login() {
  const nav = useNavigate()
  const [step, setStep] = useState<"pw" | "otp">("pw")
  const [otp, setOtp] = useState("")
  return (
    <div className="flex min-h-svh items-center justify-center bg-surface-50 p-4">
      <Card className="w-full max-w-sm gap-5 p-6">
        <div>
          <div className="text-lg font-semibold text-brand-700">SnapRemote back office</div>
          <div className="mt-1 flex items-center gap-2 text-sm text-ink-600">Environment <Pill tone="warn">srtest · Stripe test mode</Pill></div>
        </div>
        {step === "pw" ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setStep("otp") }}>
            <div className="space-y-1"><Label>Work email</Label><Input type="email" defaultValue="karen@snapremote.com" /></div>
            <div className="space-y-1"><Label>Password</Label><Input type="password" defaultValue="password123" /></div>
            <Button type="submit" className="w-full">Continue</Button>
            <button type="button" className="w-full text-center text-xs text-brand-600" onClick={() => toast("Reset link sent to your email")}>Forgot password?</button>
          </form>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-ink-600">Enter the 6-digit code from your authenticator app.</p>
            <div className="flex justify-center">
              <InputOTP maxLength={6} value={otp} onChange={setOtp}>
                <InputOTPGroup>{[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} />)}</InputOTPGroup>
              </InputOTP>
            </div>
            <Button className="w-full" onClick={() => { toast.success("Signed in"); nav("/admin") }}>Verify and sign in</Button>
            <button className="w-full text-center text-xs text-ink-600" onClick={() => { setStep("pw"); setOtp("") }}>Back</button>
            <p className="text-center text-xs text-ink-400">Demo: any code works.</p>
          </div>
        )}
      </Card>
    </div>
  )
}
