import {useEffect, useState} from "react"
import type {CSSProperties} from "react"
import {addPropertyControls, ControlType} from "framer"

type Member = {id: string}
type Memberstack = {
    getCurrentMember: () => Promise<{data: Member | null}>
    getMemberCookie: () => string | undefined
    openModal: (type: string, options?: object) => Promise<unknown>
}

type Props = {
    backendUrl: string
    appearance: "Auto" | "Light" | "Dark"
    style?: CSSProperties
}

type Result = "checking" | "login" | "pending" | "charged" | "failed" | "refunded" | "unavailable"

const ORDER_ID_PATTERN = /^CC[A-F0-9]{18}$/
const COLORS = {
    light: {text: "#171512", muted: "#615b52", border: "#cdc3b3", accent: "#715a14"},
    dark: {text: "#f0ebe0", muted: "#bcb3a6", border: "#38312a", accent: "#dfbc6a"},
}

function getOrderId(): string | null {
    const params = new URLSearchParams(window.location.search)
    const fromUrl = params.get("order_id") || params.get("orderId")
    const fromSession = sessionStorage.getItem("cc:hdfc:orderId")
    const orderId = fromUrl || fromSession
    return orderId && ORDER_ID_PATTERN.test(orderId) ? orderId : null
}

export default function HdfcPaymentReturn(props: Props) {
    const {backendUrl, appearance, style} = props
    const [result, setResult] = useState<Result>("checking")
    const [attempt, setAttempt] = useState(0)
    const [message, setMessage] = useState("Checking payment status...")
    const [dark, setDark] = useState(appearance === "Dark")
    const colors = dark ? COLORS.dark : COLORS.light

    useEffect(() => {
        if (appearance !== "Auto") {
            setDark(appearance === "Dark")
            return
        }
        const media = window.matchMedia?.("(prefers-color-scheme: dark)")
        const update = () => setDark(media?.matches ?? false)
        update()
        media?.addEventListener?.("change", update)
        return () => media?.removeEventListener?.("change", update)
    }, [appearance])

    useEffect(() => {
        let active = true
        const controller = new AbortController()

        async function confirmPayment() {
            setResult("checking")
            setMessage("Checking payment status...")
            const orderId = getOrderId()
            if (!orderId) {
                setResult("unavailable")
                setMessage("We could not find this payment reference. Please sign in and contact support if your payment was completed.")
                return
            }

            try {
                const backend = new URL(backendUrl)
                if (backend.protocol !== "https:" || backend.username || backend.password) {
                    throw new Error("invalid_backend")
                }

                const sdk = (window as unknown as {$memberstackDom?: Memberstack}).$memberstackDom
                const member = await sdk?.getCurrentMember()
                if (!active) return
                if (!sdk || !member?.data) {
                    setResult("login")
                    setMessage("Sign in with the account used for this purchase to verify payment.")
                    return
                }

                const token = sdk.getMemberCookie()
                if (!token) {
                    setResult("login")
                    setMessage("Your sign-in needs refreshing. Sign in again to verify payment.")
                    return
                }

                const response = await fetch(new URL("/api/hdfc-confirm", backend), {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({orderId}),
                    cache: "no-store",
                    credentials: "omit",
                    redirect: "error",
                    signal: controller.signal,
                })
                const data = await response.json().catch(() => ({}))
                if (!active) return

                if (response.status === 401) {
                    setResult("login")
                    setMessage("Sign in with the account used for this purchase to verify payment.")
                    return
                }
                if (!response.ok) throw new Error(data?.error || "confirmation_failed")

                if (data.status === "charged") {
                    sessionStorage.removeItem("cc:hdfc:orderId")
                    setResult("charged")
                    setMessage("Payment confirmed. Your order has been recorded.")
                } else if (data.status === "pending") {
                    setResult("pending")
                    setMessage("Payment is still processing. Check again in a moment.")
                } else if (data.status === "failed") {
                    sessionStorage.removeItem("cc:hdfc:orderId")
                    setResult("failed")
                    setMessage("The payment was not completed. No access was granted.")
                } else if (data.status === "refunded") {
                    sessionStorage.removeItem("cc:hdfc:orderId")
                    setResult("refunded")
                    setMessage("This payment was refunded. Contact support if you believe this is incorrect.")
                } else {
                    setResult("unavailable")
                    setMessage("Payment status is unavailable. Please try again.")
                }
            } catch {
                if (!active || controller.signal.aborted) return
                setResult("unavailable")
                setMessage("We could not verify the payment right now. Please try again.")
            }
        }

        confirmPayment()
        return () => {
            active = false
            controller.abort()
        }
    }, [backendUrl, attempt])

    async function signInAndRetry() {
        const sdk = (window as unknown as {$memberstackDom?: Memberstack}).$memberstackDom
        if (sdk) {
            try {
                await sdk.openModal("LOGIN")
            } catch {}
        }
        setAttempt(value => value + 1)
    }

    const canRetry = result === "pending" || result === "unavailable" || result === "login"
    return (
        <section
            style={{
                ...style,
                color: colors.text,
                border: `1px solid ${colors.border}`,
                borderRadius: 4,
                padding: 24,
                fontFamily: "IBM Plex Serif, serif",
            }}
            aria-live="polite"
            aria-busy={result === "checking"}
        >
            <p style={{margin: "0 0 16px", lineHeight: 1.6}}>{message}</p>
            {canRetry && (
                <button
                    type="button"
                    onClick={() => result === "login" ? signInAndRetry() : setAttempt(value => value + 1)}
                    style={{
                        minHeight: 44,
                        padding: "10px 16px",
                        color: colors.accent,
                        border: `1px solid ${colors.accent}`,
                        borderRadius: 4,
                        background: "transparent",
                        cursor: "pointer",
                    }}
                >
                    {result === "login" ? "Sign in and check" : "Check payment again"}
                </button>
            )}
        </section>
    )
}

HdfcPaymentReturn.defaultProps = {
    backendUrl: "https://cc-sync-eight.vercel.app",
    appearance: "Auto",
}

addPropertyControls(HdfcPaymentReturn, {
    backendUrl: {type: ControlType.String, title: "Backend URL"},
    appearance: {
        type: ControlType.Enum,
        title: "Appearance",
        options: ["Auto", "Light", "Dark"],
        defaultValue: "Auto",
    },
})
