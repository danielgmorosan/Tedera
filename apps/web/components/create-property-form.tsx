"use client"

import { useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Building2, CheckCircle2, Circle, Loader2, AlertCircle, ImagePlus, X, Wallet } from "lucide-react"
import { useWallet } from "@/context/wallet-context"
import { explainChainError } from "@/lib/market"
import { marketAddress, explorerAddress } from "@/lib/ats/config"

type StepId = "upload" | "token" | "marketRole" | "issuerRoles" | "listing" | "publish"

const STEPS: { id: StepId; label: string; wallet: boolean }[] = [
  { id: "upload", label: "Upload photos", wallet: false },
  { id: "token", label: "Create the property token (ATS equity)", wallet: true },
  { id: "marketRole", label: "Allow Tedera Market to mint shares to buyers", wallet: true },
  { id: "issuerRoles", label: "Give yourself dividend and investor-list permissions", wallet: true },
  { id: "listing", label: "Open the sale", wallet: true },
  { id: "publish", label: "Publish the property page", wallet: false },
]

type StepState = "todo" | "running" | "done" | "error"

interface Progress {
  imageUrls?: string[]
  tokenId?: string
  tokenAddress?: string
  done: StepId[]
}

const DRAFT_KEY = "tedera-listing-draft"

const emptyForm = {
  name: "",
  symbol: "",
  location: "",
  type: "real-estate" as "real-estate" | "forest" | "solar",
  description: "",
  totalShares: "",
  pricePerShare: "",
  nominalValue: "",
  expectedYield: "",
  area: "",
  established: "",
  tags: "",
  whitelistOnly: false,
  saleDays: "",
}

export function CreatePropertyForm({ onCreated }: { onCreated?: () => void }) {
  const { isAuthenticated, accountId, connect, connecting, ensureWallet, authFetch } = useWallet()
  const [form, setForm] = useState(emptyForm)
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<Progress>({ done: [] })
  const [stepState, setStepState] = useState<Partial<Record<StepId, StepState>>>({})
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [createdId, setCreatedId] = useState<string | null>(null)

  // Resume an interrupted listing (e.g. the wallet was closed half-way).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY)
      if (!raw) return
      const draft = JSON.parse(raw)
      if (draft.accountId && draft.accountId !== accountId) return
      setForm({ ...emptyForm, ...draft.form })
      setProgress(draft.progress ?? { done: [] })
      const states: Partial<Record<StepId, StepState>> = {}
      for (const id of draft.progress?.done ?? []) states[id as StepId] = "done"
      setStepState(states)
    } catch {}
  }, [accountId])

  const saveDraft = (p: Progress) => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ accountId, form, progress: p }))
  }

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }))

  const totalShares = Number.parseInt(form.totalShares) || 0
  const price = Number.parseFloat(form.pricePerShare) || 0
  const valid =
    form.name.trim().length >= 3 &&
    /^[A-Za-z0-9]{2,10}$/.test(form.symbol) &&
    totalShares > 0 &&
    price > 0 &&
    !!marketAddress

  const markStep = (id: StepId, state: StepState) => setStepState((s) => ({ ...s, [id]: state }))

  async function runStep(id: StepId, p: Progress, fn: () => Promise<Partial<Progress> | void>): Promise<Progress> {
    if (p.done.includes(id)) return p
    markStep(id, "running")
    try {
      const patch = (await fn()) || {}
      const next = { ...p, ...patch, done: [...p.done, id] }
      setProgress(next)
      saveDraft(next)
      markStep(id, "done")
      return next
    } catch (err) {
      markStep(id, "error")
      throw err
    }
  }

  async function submit() {
    if (!valid || !accountId) return
    setRunning(true)
    setError(null)
    try {
      await ensureWallet()
      const sdk = await import("@/lib/ats/sdk")
      const actions = await import("@/lib/market-actions")
      let p = progress

      p = await runStep("upload", p, async () => {
        const imageUrls: string[] = []
        for (const file of files) {
          const body = new FormData()
          body.append("file", file)
          const res = await authFetch("/api/upload", { method: "POST", body })
          const json = await res.json()
          if (!res.ok) throw new Error(json.error ?? `Upload failed for ${file.name}`)
          imageUrls.push(json.imageUrl)
        }
        return { imageUrls }
      })

      p = await runStep("token", p, async () => {
        const created = await sdk.createPropertyToken(
          {
            name: form.name.trim(),
            symbol: form.symbol.trim(),
            totalShares,
            nominalValue: form.nominalValue || form.pricePerShare,
            currency: "USD",
            whitelistOnly: form.whitelistOnly,
          },
          accountId,
        )
        return { tokenId: created.tokenId, tokenAddress: created.evmTokenAddress }
      })

      p = await runStep("marketRole", p, async () => {
        await sdk.grantRole(p.tokenId!, sdk.ATS_ROLES.ISSUER, marketAddress)
      })

      p = await runStep("issuerRoles", p, async () => {
        await sdk.grantIssuerOperatorRoles(p.tokenId!, accountId)
      })

      p = await runStep("listing", p, async () => {
        const days = Number.parseInt(form.saleDays) || 0
        const saleEnd = days > 0 ? new Date(Date.now() + days * 86_400_000) : undefined
        await actions.createListing(p.tokenAddress!, price, totalShares, saleEnd)
      })

      let propertyId: string | null = null
      p = await runStep("publish", p, async () => {
        const res = await authFetch("/api/properties", {
          method: "POST",
          body: JSON.stringify({
            name: form.name.trim(),
            symbol: form.symbol.trim().toUpperCase(),
            location: form.location || undefined,
            type: form.type,
            description: form.description || undefined,
            image: p.imageUrls?.[0],
            images: p.imageUrls ?? [],
            expectedYield: form.expectedYield ? Number(form.expectedYield) : undefined,
            area: form.area || undefined,
            established: form.established || undefined,
            tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
            tokenId: p.tokenId,
            tokenAddress: p.tokenAddress,
          }),
        })
        const json = await res.json()
        if (!res.ok && res.status !== 409) throw new Error(json.error ?? "Could not publish the property page")
        propertyId = json.property?._id ?? null
      })

      localStorage.removeItem(DRAFT_KEY)
      setCreatedId(propertyId ?? "done")
      onCreated?.()
    } catch (err) {
      console.error("Listing failed", err)
      setError(explainChainError(err))
    } finally {
      setRunning(false)
    }
  }

  function reset() {
    localStorage.removeItem(DRAFT_KEY)
    setForm(emptyForm)
    setFiles([])
    setProgress({ done: [] })
    setStepState({})
    setError(null)
    setCreatedId(null)
  }

  if (!isAuthenticated) {
    return (
      <div className="text-center py-12">
        <Wallet className="h-12 w-12 text-slate-300 mx-auto mb-4" />
        <h3 className="text-xl font-semibold text-slate-900 mb-2">Connect a wallet to list a property</h3>
        <p className="text-slate-500 mb-6">Your wallet becomes the owner of the property token. No approval from Tedera is needed.</p>
        <Button onClick={() => connect().catch(() => {})} disabled={connecting} className="bg-emerald-600 hover:bg-emerald-700">
          {connecting ? "Connecting…" : "Connect wallet"}
        </Button>
      </div>
    )
  }

  if (createdId) {
    return (
      <div className="text-center py-12">
        <CheckCircle2 className="h-12 w-12 text-emerald-600 mx-auto mb-4" />
        <h3 className="text-xl font-semibold text-slate-900 mb-2">{form.name} is live</h3>
        <p className="text-slate-500 mb-2">Investors can buy shares now. You manage it from the My properties tab.</p>
        {progress.tokenAddress && (
          <a className="text-sm text-emerald-700 underline" href={explorerAddress(progress.tokenAddress)} target="_blank" rel="noreferrer">
            View the token on HashScan
          </a>
        )}
        <div className="mt-6">
          <Button variant="outline" onClick={reset}>List another property</Button>
        </div>
      </div>
    )
  }

  const locked = running || progress.done.includes("token")

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
      <div className="space-y-6">
        <Section title="Property">
          <Field label="Name *">
            <Input value={form.name} disabled={locked} onChange={(e) => set("name", e.target.value)} placeholder="Riverside Apartments" />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Token symbol *" hint="2–10 letters or digits">
              <Input value={form.symbol} disabled={locked} onChange={(e) => set("symbol", e.target.value.toUpperCase())} placeholder="RVSD" maxLength={10} />
            </Field>
            <Field label="Type">
              <Select value={form.type} onValueChange={(v) => set("type", v as typeof form.type)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="real-estate">Real estate</SelectItem>
                  <SelectItem value="solar">Solar / energy</SelectItem>
                  <SelectItem value="forest">Forest / land</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label="Location">
            <Input value={form.location} onChange={(e) => set("location", e.target.value)} placeholder="Cluj-Napoca, Romania" />
          </Field>
          <Field label="Description">
            <Textarea rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <div className="grid grid-cols-3 gap-4">
            <Field label="Expected yield %">
              <Input type="number" min="0" step="0.1" value={form.expectedYield} onChange={(e) => set("expectedYield", e.target.value)} />
            </Field>
            <Field label="Area">
              <Input value={form.area} onChange={(e) => set("area", e.target.value)} placeholder="1,200 m²" />
            </Field>
            <Field label="Established">
              <Input value={form.established} onChange={(e) => set("established", e.target.value)} placeholder="2019" />
            </Field>
          </div>
          <Field label="Tags" hint="Comma-separated">
            <Input value={form.tags} onChange={(e) => set("tags", e.target.value)} placeholder="residential, rental income" />
          </Field>
          <Field label="Photos">
            <div className="flex flex-wrap gap-3">
              {files.map((f, i) => (
                <div key={i} className="relative h-20 w-28 rounded-lg overflow-hidden border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={URL.createObjectURL(f)} alt="" className="h-full w-full object-cover" />
                  {!progress.done.includes("upload") && (
                    <button type="button" className="absolute top-1 right-1 bg-white/90 rounded-full p-0.5" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
              {!progress.done.includes("upload") && (
                <label className="h-20 w-28 rounded-lg border-2 border-dashed flex items-center justify-center cursor-pointer text-slate-400 hover:text-slate-600">
                  <ImagePlus className="h-6 w-6" />
                  <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
                </label>
              )}
            </div>
          </Field>
        </Section>

        <Section title="Sale terms">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Shares for sale *" hint="Whole shares; this is the token's max supply">
              <Input type="number" min="1" step="1" value={form.totalShares} disabled={locked} onChange={(e) => set("totalShares", e.target.value)} placeholder="10000" />
            </Field>
            <Field label="Price per share (HBAR) *">
              <Input type="number" min="0" step="0.01" value={form.pricePerShare} disabled={progress.done.includes("listing")} onChange={(e) => set("pricePerShare", e.target.value)} placeholder="25" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Sale length (days)" hint="Leave empty for no deadline">
              <Input type="number" min="0" step="1" value={form.saleDays} disabled={progress.done.includes("listing")} onChange={(e) => set("saleDays", e.target.value)} />
            </Field>
            <Field label="Nominal value per share" hint="Informational, stored on the token">
              <Input value={form.nominalValue} disabled={locked} onChange={(e) => set("nominalValue", e.target.value)} placeholder={form.pricePerShare || "25"} />
            </Field>
          </div>
          <div className="flex items-center justify-between rounded-xl border p-4">
            <div>
              <div className="font-medium text-slate-900">Approved investors only</div>
              <div className="text-sm text-slate-500">
                Off: anyone can buy and you can block wallets. On: you approve each wallet before it can buy.
              </div>
            </div>
            <Switch checked={form.whitelistOnly} disabled={locked} onCheckedChange={(v) => set("whitelistOnly", v)} />
          </div>
          {totalShares > 0 && price > 0 && (
            <div className="text-sm text-slate-600">
              Raise if fully sold: <span className="font-semibold text-slate-900">{(totalShares * price).toLocaleString()} HBAR</span>
            </div>
          )}
        </Section>
      </div>

      <Card className="h-fit rounded-2xl border-slate-200 lg:sticky lg:top-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-emerald-600" /> Publish
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ol className="space-y-3">
            {STEPS.map((step) => {
              const state = stepState[step.id] ?? "todo"
              return (
                <li key={step.id} className="flex items-start gap-3 text-sm">
                  {state === "done" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                  ) : state === "running" ? (
                    <Loader2 className="h-4 w-4 text-emerald-600 animate-spin mt-0.5 shrink-0" />
                  ) : state === "error" ? (
                    <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
                  ) : (
                    <Circle className="h-4 w-4 text-slate-300 mt-0.5 shrink-0" />
                  )}
                  <span className={state === "done" ? "text-slate-500" : "text-slate-800"}>
                    {step.label}
                    {step.wallet && <span className="text-slate-400"> · wallet</span>}
                  </span>
                </li>
              )
            })}
          </ol>
          <p className="text-xs text-slate-500">
            You will approve four transactions in your wallet. If one fails or you close the wallet, press the button again to continue from that step.
          </p>
          {!marketAddress && (
            <div className="text-sm text-amber-700 bg-amber-50 p-3 rounded-lg">The market contract address is not configured for this deployment.</div>
          )}
          {error && <div className="text-sm text-red-700 bg-red-50 p-3 rounded-lg">{error}</div>}
          <Button className="w-full bg-emerald-600 hover:bg-emerald-700" disabled={!valid || running} onClick={submit}>
            {running ? (
              <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Working…</>
            ) : progress.done.length > 0 ? (
              "Continue"
            ) : (
              "Create and list property"
            )}
          </Button>
          {progress.done.length > 0 && !running && (
            <button type="button" className="text-xs text-slate-500 underline w-full" onClick={reset}>
              Discard this draft
            </button>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
      <div className="space-y-4">{children}</div>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm font-medium text-slate-700">{label}</Label>
      {children}
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  )
}
