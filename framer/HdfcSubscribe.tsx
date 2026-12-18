import {forwardRef, useEffect, useRef, useState} from "react"
import type {ComponentType} from "react"

type Member = {id: string}
type Memberstack = {
    getCurrentMember: () => Promise<{data: Member | null}>
    getMemberCookie: () => string | undefined
    openModal: (type: string, options?: object) => Promise<unknown>
    hideModal: () => Promise<unknown>
}

type Currency = "INR" | "USD"

const BACKEND_URL = "https://cc-sync-eight.vercel.app"
const PAYMENT_HOSTS = new Set(["smartgateway.hdfcuat.bank.in"])
const ORDER_ID_PATTERN = /^CC[A-F0-9]{18}$/
const USD_CHECKOUT_ENABLED = false

const messages: Record<string, string> = {
    login_required: "Please sign in and try again.",
    invalid_session: "Please sign out, sign in, and try again.",
    checkout_in_progress: "A previous payment is still open. Complete it or contact support before trying again.",
    checkout_request_finished: "This checkout attempt has ended. Please click subscribe again to start a new one.",
    payment_already_completed: "Payment is confirmed. Your membership is active. Refresh the page if access has not updated.",
    checkout_not_configured: "Checkout is not available right now.",
    hdfc_not_configured: "The payment service is not configured yet.",
    renewal_not_open: "Renewal is not available yet for this account.",
    origin_not_allowed: "Checkout is not enabled for this website address.",
}

function withCheckout(Component: ComponentType<any>): ComponentType<any> {
    return forwardRef<any, any>(function HdfcSubscribe(props, ref) {
        const busy = useRef(false)
        const mounted = useRef(true)
        const controller = useRef<AbortController | null>(null)
        const [loading, setLoading] = useState(false)

        useEffect(() => {
            mounted.current = true
            return () => {
                mounted.current = false
                controller.current?.abort()
            }
        }, [])

        async function startCheckout(currency: Currency) {
            if (busy.current) return
            if (currency === "USD" && !USD_CHECKOUT_ENABLED) {
                window.alert("USD checkout is not enabled for UAT.")
                return
            }
            busy.current = true
            setLoading(true)
            let timeout: ReturnType<typeof setTimeout> | undefined

            try {
                if (BACKEND_URL.includes("YOUR-PUBLIC-UAT-BACKEND")) {
                    window.alert("Set the public UAT backend URL in HdfcSubscribe first.")
                    return
                }
                const backend = new URL(BACKEND_URL)
                if (backend.protocol !== "https:" || backend.username || backend.password) {
                    throw new Error("Checkout requires an HTTPS backend address.")
                }

                const sdk = (window as unknown as {$memberstackDom?: Memberstack})
                    .$memberstackDom
                if (!sdk) {
                    window.alert("Sign-in is still loading. Please try again.")
                    return
                }

                let member = (await sdk.getCurrentMember()).data
                if (!member) {
                    await sdk.openModal("LOGIN", {signup: {plans: []}})
                    member = (await sdk.getCurrentMember()).data
                    if (!member) return
                    await sdk.hideModal()
                }
                if (!mounted.current) return

                const token = sdk.getMemberCookie()
                if (!token) {
                    window.alert(messages.login_required)
                    return
                }

                const pending = new AbortController()
                controller.current = pending
                timeout = setTimeout(() => pending.abort(), 30000)

                const response = await fetch(new URL("/api/hdfc-checkout", backend), {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({
                        currency,
                        requestId: crypto.randomUUID(),
                    }),
                    cache: "no-store",
                    credentials: "omit",
                    redirect: "error",
                    signal: pending.signal,
                })
                const result = await response.json().catch(() => ({}))
                if (!mounted.current) return
                if (!response.ok) {
                    window.alert(messages[result?.error] || "Checkout is temporarily unavailable. Please try again.")
                    return
                }

                if (typeof result?.orderId !== "string" ||
                    !ORDER_ID_PATTERN.test(result.orderId)) {
                    window.alert("Checkout returned an invalid order reference.")
                    return
                }
                if ((await sdk.getCurrentMember()).data?.id !== member.id ||
                    !mounted.current || pending.signal.aborted) return

                const checkout = new URL(result.url)
                if (checkout.protocol !== "https:" || checkout.username ||
                    checkout.password || !PAYMENT_HOSTS.has(checkout.hostname)) {
                    window.alert("Checkout returned an untrusted payment address.")
                    return
                }

                sessionStorage.setItem("cc:hdfc:orderId", result.orderId)
                window.location.assign(checkout.href)
            } catch {
                if (mounted.current) {
                    window.alert("Checkout did not open. Check your connection and try again.")
                }
            } finally {
                if (timeout) clearTimeout(timeout)
                controller.current = null
                busy.current = false
                if (mounted.current) setLoading(false)
            }
        }

        return (
            <Component
                {...props}
                ref={ref}
                onSubscribeInr={() => startCheckout("INR")}
                onSubscribeUsd={() => startCheckout("USD")}
                aria-busy={loading}
            />
        )
    })
}

export function withHdfcSubscribe(Component: ComponentType<any>): ComponentType<any> {
    return withCheckout(Component)
}
