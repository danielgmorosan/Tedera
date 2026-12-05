"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Building2, ChevronDown, ChevronRight, Loader2, Plus, Wallet } from "lucide-react";
import { CreatePropertyForm } from "@/components/create-property-form";
import { ManagePropertyPanel, type OwnedProperty } from "@/components/manage-property-panel";
import { useWallet } from "@/context/wallet-context";
import { getProceeds, explainChainError } from "@/lib/market";

interface PropertyRow extends OwnedProperty {
  symbol?: string;
  image?: string;
  location?: string;
  totalShares: number;
  availableShares: number;
  pricePerShare: number;
  status?: "open" | "closed";
}

/**
 * "My properties": every wallet manages the properties it issued.
 * There is no platform admin role; ownership is checked on-chain.
 */
export function AdminDashboard() {
  const { account, isAuthenticated, connect, connecting, ensureWallet } = useWallet();
  const [tab, setTab] = useState("mine");
  const [properties, setProperties] = useState<PropertyRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [proceeds, setProceeds] = useState<number | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!account) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/properties?issuer=${account}&pageSize=100`);
      const body = await res.json();
      const rows: PropertyRow[] = body.properties ?? [];
      setProperties(rows);
      setProceeds(await getProceeds(account).catch(() => null));
      // Refresh cached sale figures in the background.
      rows.forEach((p) => fetch(`/api/properties/${p._id}/sync`, { method: "POST" }).catch(() => {}));
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    load();
  }, [load]);

  async function withdraw() {
    setWithdrawing(true);
    setNotice(null);
    try {
      await ensureWallet();
      const { withdrawProceeds } = await import("@/lib/market-actions");
      await withdrawProceeds();
      setNotice("Sale proceeds sent to your wallet.");
      await load();
    } catch (err) {
      setNotice(explainChainError(err));
    } finally {
      setWithdrawing(false);
    }
  }

  const sold = properties.reduce((sum, p) => sum + (p.totalShares - p.availableShares), 0);
  const raised = properties.reduce((sum, p) => sum + (p.totalShares - p.availableShares) * p.pricePerShare, 0);

  return (
    <div className="min-h-screen flex flex-col">
      <div className="bg-white flex h-[54px] items-center px-[48px] border-b border-[rgba(46,46,46,0.05)]">
        <Building2 className="h-[18px] w-[18px] text-[#525866] mr-2" />
        <p className="font-medium text-[#0a0d14] text-[16px]">My properties</p>
      </div>

      <div className="px-4 sm:px-6 lg:px-12 py-6 sm:py-8 lg:py-10 space-y-8">
        {!isAuthenticated ? (
          <Card className="rounded-3xl max-w-xl mx-auto">
            <CardContent className="p-10 text-center">
              <Wallet className="h-12 w-12 text-slate-300 mx-auto mb-4" />
              <h3 className="text-xl font-semibold text-slate-900 mb-2">Connect your wallet</h3>
              <p className="text-slate-500 mb-6">
                List a property, run its sale and pay dividends straight from your wallet. You stay the owner of the token; Tedera never needs to approve anything.
              </p>
              <Button onClick={() => connect().catch(() => {})} disabled={connecting} className="bg-emerald-600 hover:bg-emerald-700">
                {connecting ? "Connecting…" : "Connect wallet"}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Summary label="Properties" value={String(properties.length)} />
              <Summary label="Shares sold" value={sold.toLocaleString()} />
              <Summary label="Raised" value={`${raised.toLocaleString()} HBAR`} />
              <Card className="rounded-2xl">
                <CardContent className="p-5">
                  <div className="text-xs text-slate-500">Ready to withdraw</div>
                  <div className="text-2xl font-semibold text-slate-900">{proceeds === null ? "–" : `${proceeds.toLocaleString()} HBAR`}</div>
                  <Button size="sm" className="mt-2 bg-emerald-600 hover:bg-emerald-700" disabled={!proceeds || withdrawing} onClick={withdraw}>
                    {withdrawing ? <Loader2 className="h-3 w-3 animate-spin" /> : "Withdraw"}
                  </Button>
                </CardContent>
              </Card>
            </div>
            {notice && <div className="text-sm bg-slate-50 p-3 rounded-lg">{notice}</div>}

            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="rounded-xl">
                <TabsTrigger value="mine">My properties</TabsTrigger>
                <TabsTrigger value="new"><Plus className="h-3.5 w-3.5 mr-1" /> List a property</TabsTrigger>
              </TabsList>

              <TabsContent value="mine" className="mt-6">
                {loading ? (
                  <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
                ) : properties.length === 0 ? (
                  <Card className="rounded-2xl">
                    <CardContent className="p-10 text-center">
                      <p className="text-slate-600 mb-4">You have not listed a property yet.</p>
                      <Button onClick={() => setTab("new")} className="bg-emerald-600 hover:bg-emerald-700">List your first property</Button>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-3">
                    {properties.map((p) => (
                      <Card key={p._id} className="rounded-2xl overflow-hidden">
                        <button
                          type="button"
                          className="w-full flex items-center gap-4 p-4 text-left hover:bg-slate-50"
                          onClick={() => setExpanded(expanded === p._id ? null : p._id)}
                        >
                          {expanded === p._id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.image || "/placeholder.svg"} alt="" className="h-12 w-16 rounded-lg object-cover" />
                          <div className="flex-1 min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{p.name} <span className="text-slate-400 font-normal">{p.symbol}</span></div>
                            <div className="text-xs text-slate-500 truncate">{p.location || p.tokenId}</div>
                          </div>
                          <div className="text-sm text-slate-600 hidden md:block">
                            {(p.totalShares - p.availableShares).toLocaleString()} / {p.totalShares.toLocaleString()} sold
                          </div>
                          <Badge variant="outline" className={p.status === "open" ? "border-emerald-200 text-emerald-700" : ""}>
                            {p.status === "open" ? "Open" : "Closed"}
                          </Badge>
                          {p.hidden && <Badge variant="outline">Hidden</Badge>}
                        </button>
                        {expanded === p._id && <ManagePropertyPanel property={p} onChanged={load} />}
                      </Card>
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="new" className="mt-6">
                <Card className="rounded-2xl">
                  <CardContent className="p-6 sm:p-8">
                    <CreatePropertyForm onCreated={load} />
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </>
        )}
      </div>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <Card className="rounded-2xl">
      <CardContent className="p-5">
        <div className="text-xs text-slate-500">{label}</div>
        <div className="text-2xl font-semibold text-slate-900">{value}</div>
      </CardContent>
    </Card>
  );
}
