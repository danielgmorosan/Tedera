"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Loader2, ExternalLink } from "lucide-react"
import { useWallet } from "@/context/wallet-context"
import { useDividendDistribution } from "@/hooks/use-dividend-distribution"
import {
  getListing,
  getDividends,
  requiredFundingHbar,
  explainChainError,
  type ListingState,
  type DividendState,
} from "@/lib/market"
import { explorerAddress } from "@/lib/ats/config"

export interface OwnedProperty {
  _id: string
  name: string
  tokenId: string
  tokenAddress: string
  hidden?: boolean
}

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function ManagePropertyPanel({ property, onChanged }: { property: OwnedProperty; onChanged?: () => void }) {
  const { ensureWallet, authFetch } = useWallet()
  const { declareAndFund, topUpDividend } = useDividendDistribution()

  const [listing, setListing] = useState<ListingState | null>(null)
  const [dividends, setDividends] = useState<DividendState[]>([])
  const [whitelist, setWhitelist] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null)

  const [price, setPrice] = useState("")
  const [perShare, setPerShare] = useState("")
  const [recordDate, setRecordDate] = useState(() => toLocalInput(new Date(Date.now() + 10 * 60_000)))
  const [executionDate, setExecutionDate] = useState(() => toLocalInput(new Date(Date.now() + 20 * 60_000)))
  const [fundingNeeded, setFundingNeeded] = useState<number | null>(null)
  const [investor, setInvestor] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [l, d] = await Promise.all([getListing(property.tokenAddress), getDividends(property.tokenAddress)])
      setListing(l)
      setDividends(d.sort((a, b) => b.dividendId - a.dividendId))
      if (l) setPrice(String(l.pricePerShareHbar))
      const sdk = await import("@/lib/ats/sdk")
      setWhitelist(await sdk.isWhitelistMode(property.tokenId).catch(() => null))
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }, [property.tokenAddress, property.tokenId])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const amount = Number(perShare)
    if (!amount) return setFundingNeeded(null)
    requiredFundingHbar(property.tokenAddress, amount).then(setFundingNeeded).catch(() => setFundingNeeded(null))
  }, [perShare, property.tokenAddress])

  async function act(label: string, fn: () => Promise<unknown>, success: string) {
    setBusy(label)
    setMessage(null)
    try {
      await ensureWallet()
      await fn()
      setMessage({ kind: "ok", text: success })
      await load()
      onChanged?.()
    } catch (err) {
      setMessage({ kind: "error", text: explainChainError(err) })
    } finally {
      setBusy(null)
    }
  }

  if (loading) {
    return <div className="flex items-center gap-2 text-sm text-slate-500 p-4"><Loader2 className="h-4 w-4 animate-spin" /> Reading from Hedera…</div>
  }

  if (!listing) {
    return <div className="text-sm text-slate-600 p-4">This token is not listed on Tedera Market.</div>
  }

  const recDate = new Date(recordDate)
  const execDate = new Date(executionDate)
  const dividendValid = Number(perShare) > 0 && recDate > new Date() && execDate >= recDate

  return (
    <div className="space-y-8 p-4">
      {message && (
        <div className={`text-sm p-3 rounded-lg ${message.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{message.text}</div>
      )}

      <section className="space-y-3">
        <h4 className="font-semibold text-slate-900">Sale</h4>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <Stat label="Sold" value={`${listing.sharesSold.toLocaleString()} / ${listing.maxShares.toLocaleString()}`} />
          <Stat label="Price" value={`${listing.pricePerShareHbar} HBAR`} />
          <Stat label="Status" value={listing.open ? "Open" : "Closed"} />
          <Stat label="Deadline" value={listing.saleEnd ? listing.saleEnd.toLocaleDateString() : "None"} />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Price per share (HBAR)</Label>
            <Input className="w-40" type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <Button
            variant="outline"
            disabled={!!busy || !(Number(price) > 0)}
            onClick={() =>
              act("price", async () => {
                const { updateListing } = await import("@/lib/market-actions")
                await updateListing(property.tokenAddress, Number(price), listing.saleEnd, listing.active)
              }, "Price updated.")
            }
          >
            {busy === "price" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Update price"}
          </Button>
          <Button
            variant="outline"
            disabled={!!busy}
            onClick={() =>
              act("toggle", async () => {
                const { updateListing } = await import("@/lib/market-actions")
                await updateListing(property.tokenAddress, listing.pricePerShareHbar, listing.saleEnd, !listing.active)
              }, listing.active ? "Sale paused." : "Sale reopened.")
            }
          >
            {busy === "toggle" ? <Loader2 className="h-4 w-4 animate-spin" /> : listing.active ? "Pause sale" : "Reopen sale"}
          </Button>
        </div>
      </section>

      <section className="space-y-3">
        <h4 className="font-semibold text-slate-900">Pay a dividend</h4>
        <p className="text-sm text-slate-500">
          Holders at the record date are paid from the HBAR you deposit. They can claim from the execution date on.
        </p>
        <div className="grid md:grid-cols-3 gap-3">
          <div className="space-y-1">
            <Label className="text-xs">HBAR per share</Label>
            <Input type="number" min="0" step="0.0001" value={perShare} onChange={(e) => setPerShare(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Record date</Label>
            <Input type="datetime-local" value={recordDate} onChange={(e) => setRecordDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Payable from</Label>
            <Input type="datetime-local" value={executionDate} onChange={(e) => setExecutionDate(e.target.value)} />
          </div>
        </div>
        {fundingNeeded !== null && (
          <p className="text-sm text-slate-700">
            Deposit needed for current holders: <span className="font-semibold">{fundingNeeded.toLocaleString()} HBAR</span>
            <span className="text-slate-500"> (more if more shares sell before the record date; you can top up later)</span>
          </p>
        )}
        <Button
          className="bg-emerald-600 hover:bg-emerald-700"
          disabled={!!busy || !dividendValid}
          onClick={() =>
            act("dividend", () =>
              declareAndFund({
                tokenId: property.tokenId,
                tokenAddress: property.tokenAddress,
                amountPerShareHbar: Number(perShare),
                recordDate: recDate,
                executionDate: execDate,
                fundHbar: fundingNeeded ?? 0,
              }), "Dividend declared and funded.")
          }
        >
          {busy === "dividend" ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Approve 2 transactions…</> : "Declare and fund"}
        </Button>

        {dividends.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-2 pr-4">#</th>
                  <th className="py-2 pr-4">Per share</th>
                  <th className="py-2 pr-4">Record date</th>
                  <th className="py-2 pr-4">Payable from</th>
                  <th className="py-2 pr-4">Funded / paid</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {dividends.map((d) => (
                  <tr key={d.dividendId} className="border-t">
                    <td className="py-2 pr-4">{d.dividendId}{d.isDisabled && <Badge variant="outline" className="ml-2">cancelled</Badge>}</td>
                    <td className="py-2 pr-4">{d.amountPerShareHbar} HBAR</td>
                    <td className="py-2 pr-4">{d.recordDate.toLocaleString()}</td>
                    <td className="py-2 pr-4">{d.executionDate.toLocaleString()}</td>
                    <td className="py-2 pr-4">{d.fundedHbar} / {d.paidHbar} HBAR</td>
                    <td className="py-2">
                      {!d.isDisabled && (
                        <TopUp
                          disabled={!!busy}
                          busy={busy === `top-${d.dividendId}`}
                          onTopUp={(amount) =>
                            act(`top-${d.dividendId}`, () => topUpDividend(property.tokenAddress, d.dividendId, amount), `Added ${amount} HBAR to dividend #${d.dividendId}.`)
                          }
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h4 className="font-semibold text-slate-900">Investors</h4>
        <p className="text-sm text-slate-500">
          {whitelist === null
            ? "Could not read the investor list mode."
            : whitelist
              ? "Approved investors only: add a wallet to let it buy and hold shares."
              : "Open to everyone: add a wallet to block it from buying or receiving shares."}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Hedera account (0.0.x) or EVM address</Label>
            <Input className="w-80" value={investor} onChange={(e) => setInvestor(e.target.value.trim())} placeholder="0.0.123456" />
          </div>
          <Button
            variant="outline"
            disabled={!!busy || !investor}
            onClick={() =>
              act("listAdd", async () => {
                const sdk = await import("@/lib/ats/sdk")
                await sdk.setControlList(property.tokenId, investor, true)
              }, whitelist ? "Investor approved." : "Wallet blocked.")
            }
          >
            {whitelist ? "Approve" : "Block"}
          </Button>
          <Button
            variant="ghost"
            disabled={!!busy || !investor}
            onClick={() =>
              act("listRemove", async () => {
                const sdk = await import("@/lib/ats/sdk")
                await sdk.setControlList(property.tokenId, investor, false)
              }, whitelist ? "Approval removed." : "Wallet unblocked.")
            }
          >
            {whitelist ? "Remove approval" : "Unblock"}
          </Button>
        </div>
      </section>

      <section className="space-y-3">
        <h4 className="font-semibold text-slate-900">Visibility</h4>
        <div className="flex items-center justify-between rounded-xl border p-4 max-w-xl">
          <div>
            <div className="font-medium text-slate-900 text-sm">Show on the marketplace</div>
            <div className="text-xs text-slate-500">Hiding the page does not affect the token or existing holders.</div>
          </div>
          <Switch
            checked={!property.hidden}
            disabled={!!busy}
            onCheckedChange={async (show) => {
              setBusy("hide")
              const res = await authFetch(`/api/properties/${property._id}`, { method: "PATCH", body: JSON.stringify({ hidden: !show }) })
              setBusy(null)
              if (res.ok) onChanged?.()
              else setMessage({ kind: "error", text: (await res.json()).error ?? "Could not update visibility" })
            }}
          />
        </div>
        <a href={explorerAddress(property.tokenAddress)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-emerald-700 underline">
          Token on HashScan <ExternalLink className="h-3 w-3" />
        </a>
      </section>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="font-semibold text-slate-900">{value}</div>
    </div>
  )
}

function TopUp({ onTopUp, disabled, busy }: { onTopUp: (amount: number) => void; disabled: boolean; busy: boolean }) {
  const [amount, setAmount] = useState("")
  return (
    <div className="flex items-center gap-2">
      <Input className="h-8 w-24" type="number" min="0" step="0.1" placeholder="HBAR" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <Button size="sm" variant="outline" disabled={disabled || !(Number(amount) > 0)} onClick={() => onTopUp(Number(amount))}>
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : "Top up"}
      </Button>
    </div>
  )
}
