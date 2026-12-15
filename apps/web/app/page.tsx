'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Profile,
  Transaction,
  Invoice,
  Match,
  InterProfileOp,
  Params,
  TxCategory,
  PersonalRubro,
} from '@/types';
import {
  INITIAL_PROFILES,
  INITIAL_PARAMS,
  INITIAL_MATCHES,
  INITIAL_OPS,
} from '@/lib/data';
import {
  r2,
  fmt,
  fmtDate,
  last7,
  net,
  applied,
  txFree,
  paid,
  pending,
  invStatus,
  bankLabel,
  NEEDS_SUPPORT,
  computeIVA,
  computeMuni,
} from '@/lib/utils';
import { buildBankLedger, openBalance, periodLabel } from '@/lib/reports';
import { BANK_LEDGER_EXCEL_COLUMNS, downloadXLSX } from '@/lib/excel';
import { KpiStrip, KpiValues } from '@/components/KpiStrip';
import { api } from '@/lib/api';
import { AppHeader } from '@/components/AppHeader';
import { StatementNotes } from '@/components/StatementNotes';
import { BankPanel } from '@/components/BankPanel';
import { InvoicePanel } from '@/components/InvoicePanel';
import { MatchBar, MatchSelectionSummary } from '@/components/MatchBar';
import { BridgeModal } from '@/components/BridgeModal';
import { CloseDashboard } from '@/components/CloseDashboard';
import { StatementUploadModal } from '@/components/StatementUploadModal';
import { Toast } from '@/components/Toast';
import LandingPage from './landing/page';

export default function Home() {
  const [isAppMode, setIsAppMode] = useState<boolean>(true);
  const [profiles, setProfiles] = useState<
    Record<string, Profile & { txs: Transaction[]; invoices: Invoice[] }>
  >(INITIAL_PROFILES);
  const [profileId, setProfileId] = useState<string>('pnr');
  const [params, setParams] = useState<Params>(INITIAL_PARAMS);
  const [matches, setMatches] = useState<Match[]>(INITIAL_MATCHES);
  const [ops, setOps] = useState<InterProfileOp[]>(INITIAL_OPS);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const isSub = window.location.hostname.startsWith('sistema.');
      const hasApp = new URLSearchParams(window.location.search).get('app') === 'true';
      const isApex =
        !isSub &&
        !hasApp &&
        (window.location.pathname === '/' || window.location.hostname.includes('calculadordeimpuestosseniat.com'));
      if (isApex && !hasApp) {
        setIsAppMode(false);
      }
    }
  }, []);

  const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);
  const [selectedInvIds, setSelectedInvIds] = useState<string[]>([]);
  const [txFilter, setTxFilter] = useState<'todos' | 'sin_conciliar' | 'sugerido' | 'conciliado'>(
    'todos'
  );
  const [invFilter, setInvFilter] = useState<'todas' | 'venta' | 'compra'>('todas');
  const [month, setMonth] = useState<string>('2026-08');

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState<boolean>(false);
  const [bridgeTx, setBridgeTx] = useState<Transaction | null>(null);
  const [seq, setSeq] = useState<number>(10);

  const say = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  // Fetch live profiles or exchange rates from backend if online
  useEffect(() => {
    async function loadBackendData() {
      try {
        const liveParams = await api.getCurrentParams();
        if (liveParams) {
          setParams({
            bcv: typeof liveParams.bcv === 'string' ? parseFloat(liveParams.bcv) : liveParams.bcv,
            ut: typeof liveParams.ut === 'string' ? parseFloat(liveParams.ut) : liveParams.ut,
          });
        }
      } catch (err) {
        // Backend offline or local development, silent fallback to initial state
      }
    }
    loadBackendData();
  }, []);

  const currentProfile = profiles[profileId] || profiles.pnr;
  const profileList = Object.values(profiles);

  const handleSwitchProfile = (id: string) => {
    setProfileId(id);
    setSelectedTxIds([]);
    setSelectedInvIds([]);
    setMonth(id === 'pj' ? '2026-09' : '2026-08');
  };

  const getTxFree = useCallback(
    (t: Transaction) => txFree(matches, t),
    [matches]
  );

  const getTxApplied = useCallback(
    (t: Transaction) => applied(matches, t.id),
    [matches]
  );

  const getPending = useCallback(
    (f: Invoice) => pending(matches, f),
    [matches]
  );

  const partnerBalance = useMemo(() => {
    return r2(
      ops.reduce(
        (s, o) =>
          s +
          (['pago_por_cuenta', 'prestamo_socio'].includes(o.kind)
            ? o.amount
            : -o.amount),
        0
      )
    );
  }, [ops]);

  const isTxLinked = useCallback(
    (t: Transaction) => {
      return (
        ops.some((o) => o.personTxId === t.id || o.companyTxId === t.id) || !!t.pairId
      );
    },
    [ops]
  );

  // Suggestion engine replicating index.html and core-api suggestions
  const getSuggestion = useCallback(
    (t: Transaction) => {
      const free = getTxFree(t);
      if (free <= 0.005 || isTxLinked(t)) return null;

      const p = currentProfile;
      const amt = free;

      // 1) Internal transfer between own accounts
      if (['sin_clasificar', 'transferencia_propia'].includes(t.cat)) {
        const twin = p.txs.find(
          (o) =>
            o.id !== t.id &&
            o.bank !== t.bank &&
            o.date === t.date &&
            !o.pairId &&
            Math.abs((o.credit || o.debit) - amt) < 0.005 &&
            o.credit > 0 !== t.credit > 0 &&
            (last7(o.ref) === last7(t.ref) ||
              o.desc.includes(last7(t.ref)) ||
              t.desc.includes(last7(o.ref)))
        );
        if (twin) {
          return {
            kind: 'pair',
            twinId: twin.id,
            label: `Transferencia propia ↔ ${bankLabel(twin.bank).split(' ')[0]}`,
          };
        }
      }

      const dir = t.credit > 0 ? 'venta' : 'compra';
      const openInvoices = p.invoices.filter(
        (f) => f.dir === dir && getPending(f) > 0.005
      );

      // 2) 1 exact matching open invoice
      const one = openInvoices.find((f) => Math.abs(getPending(f) - amt) <= 0.01);
      if (one && t.cat !== 'gasto_personal') {
        return {
          kind: 'match',
          invIds: [one.id],
          label: `Conciliar con ${one.num}`,
        };
      }

      // 3) 2 open invoices summing up to the transaction
      for (let i = 0; i < openInvoices.length; i++) {
        for (let j = i + 1; j < openInvoices.length; j++) {
          if (
            Math.abs(getPending(openInvoices[i]) + getPending(openInvoices[j]) - amt) <= 0.01
          ) {
            return {
              kind: 'match',
              invIds: [openInvoices[i].id, openInvoices[j].id],
              label: `Conciliar con ${openInvoices[i].num} + ${openInvoices[j].num}`,
            };
          }
        }
      }

      // 4) PNR debit matching a PJ purchase invoice (bridge)
      if (p.type === 'PNR' && t.debit > 0) {
        const pjInv = profiles.pj.invoices.find(
          (f) => f.dir === 'compra' && Math.abs(getPending(f) - amt) <= 0.01
        );
        if (pjInv) {
          return {
            kind: 'bridge',
            invId: pjInv.id,
            label: `Pagó ${pjInv.num} de Adantech`,
          };
        }
      }

      // 5) PJ debit to socio with favorable partner balance (reimbursement)
      if (
        p.type === 'PJ' &&
        t.debit > 0 &&
        /ANDRADE/i.test(t.desc) &&
        partnerBalance >= amt - 0.01
      ) {
        return {
          kind: 'reembolso',
          label: 'Reembolso al socio',
        };
      }

      return null;
    },
    [getTxFree, isTxLinked, currentProfile, getPending, profiles.pj, partnerBalance]
  );

  const getTxStatus = useCallback(
    (t: Transaction): 'sin_conciliar' | 'sugerido' | 'conciliado' | 'clasificado' => {
      if (getTxFree(t) <= 0.005) return 'conciliado';
      if (['transferencia_propia', 'puente_socio'].includes(t.cat) && isTxLinked(t)) {
        return 'conciliado';
      }
      if (getSuggestion(t)) return 'sugerido';
      if (NEEDS_SUPPORT.includes(t.cat)) return 'sin_conciliar';
      return 'clasificado';
    },
    [getTxFree, isTxLinked, getSuggestion]
  );

  const handleToggleSelectTx = (id: string) => {
    setSelectedTxIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleToggleSelectInv = (id: string) => {
    setSelectedInvIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleUpdateCategory = (
    txId: string,
    cat: TxCategory,
    rubro?: PersonalRubro | string
  ) => {
    setProfiles((prev) => {
      const p = prev[profileId];
      const updatedTxs = p.txs.map((t) =>
        t.id === txId ? { ...t, cat, rubro: cat === 'gasto_personal' ? rubro || '' : '' } : t
      );
      return {
        ...prev,
        [profileId]: { ...p, txs: updatedTxs },
      };
    });

    // Optionally notify API in background
    api.updateTransaction(txId, { category: cat, personal_rubro: rubro }).catch(() => {});
  };

  const handleAcceptSuggestion = (t: Transaction) => {
    const s = getSuggestion(t);
    if (!s) return;

    if (s.kind === 'pair') {
      const twinId = s.twinId;
      setProfiles((prev) => {
        const p = prev[profileId];
        const updatedTxs = p.txs.map((x) => {
          if (x.id === t.id) return { ...x, cat: 'transferencia_propia' as TxCategory, pairId: twinId };
          if (x.id === twinId) return { ...x, cat: 'transferencia_propia' as TxCategory, pairId: t.id };
          return x;
        });
        return { ...prev, [profileId]: { ...p, txs: updatedTxs } };
      });
      say('Transferencia propia emparejada: no afecta ingresos ni gastos.');
    } else if (s.kind === 'match') {
      setSelectedTxIds([t.id]);
      setSelectedInvIds(s.invIds ? [...s.invIds] : []);
    } else if (s.kind === 'bridge') {
      setBridgeTx(t);
    } else if (s.kind === 'reembolso') {
      const newOpId = `o${seq + 1}`;
      setSeq((q) => q + 1);
      const newOp: InterProfileOp = {
        id: newOpId,
        kind: 'reembolso',
        date: t.date,
        amount: getTxFree(t),
        personTxId: null,
        companyTxId: t.id,
        note: 'Adantech → socio',
      };
      setOps((prev) => [...prev, newOp]);
      setProfiles((prev) => {
        const p = prev[profileId];
        const updatedTxs = p.txs.map((x) =>
          x.id === t.id ? { ...x, cat: 'puente_socio' as TxCategory } : x
        );
        return { ...prev, [profileId]: { ...p, txs: updatedTxs } };
      });
      say('Reembolso registrado: no es gasto de la PyME ni ingreso del socio.');
    }
  };

  const getMatchesOfInvoice = useCallback(
    (f: Invoice) => {
      return matches
        .filter((m) => m.invoiceId === f.id)
        .map((m) => {
          if (m.opId) {
            return {
              id: m.id,
              amount: m.amount,
              label: `socio ${fmtDate(m.date)}`,
            };
          }
          const allTxs = Object.values(profiles).flatMap((p) => p.txs);
          const t = allTxs.find((x) => x.id === m.txId);
          return {
            id: m.id,
            amount: m.amount,
            label: `${t ? bankLabel(t.bank).split(' ')[0] : ''} ${fmtDate(m.date)}`,
          };
        });
    },
    [matches, profiles]
  );

  // MatchBar summary
  const matchSummary: MatchSelectionSummary = useMemo(() => {
    const p = currentProfile;
    const txs = selectedTxIds.map((id) => p.txs.find((t) => t.id === id)).filter(Boolean) as Transaction[];
    const invs = selectedInvIds.map((id) => p.invoices.find((f) => f.id === id)).filter(Boolean) as Invoice[];

    const bank = r2(txs.reduce((s, t) => s + getTxFree(t), 0));
    const ivaRet = r2(invs.reduce((s, f) => s + (paid(matches, f.id) ? 0 : f.ivaRet), 0));
    const islrRet = r2(invs.reduce((s, f) => s + (paid(matches, f.id) ? 0 : f.islrRet), 0));
    const pend = r2(invs.reduce((s, f) => s + pending(matches, f), 0));
    const target = r2(pend + ivaRet + islrRet);

    const out: MatchSelectionSummary = {
      bank,
      ivaRet,
      islrRet,
      target,
      pend,
      state: 'idle',
      message: '',
    };

    if (!txs.length || !invs.length) {
      out.message = 'Selecciona al menos un movimiento y una factura.';
      return out;
    }

    const dirs = new Set(invs.map((f) => f.dir));
    const credit = txs.every((t) => t.credit > 0);
    const debit = txs.every((t) => t.debit > 0);

    if (
      dirs.size > 1 ||
      !(credit || debit) ||
      (credit && !dirs.has('venta')) ||
      (debit && !dirs.has('compra'))
    ) {
      out.state = 'error';
      out.message = 'Cobros con ventas y pagos con compras: no mezcles direcciones.';
      return out;
    }

    const diff = r2(bank - pend);
    if (Math.abs(diff) <= 0.01) {
      out.state = 'ok';
      out.message = 'Cuadra: banco + retenciones = total de las facturas.';
    } else if (diff < 0) {
      out.state = 'partial';
      out.message = `Faltan ${fmt(-diff)} Bs: quedará como abono parcial.`;
    } else {
      out.state = 'error';
      out.message = `El banco excede el neto pendiente en ${fmt(diff)} Bs.`;
    }

    return out;
  }, [currentProfile, selectedTxIds, selectedInvIds, getTxFree, matches]);

  const handleReconcile = () => {
    if (matchSummary.state !== 'ok' && matchSummary.state !== 'partial') return;

    const p = currentProfile;
    const txs = selectedTxIds
      .map((id) => p.txs.find((t) => t.id === id))
      .filter(Boolean) as Transaction[];
    const invs = selectedInvIds
      .map((id) => p.invoices.find((f) => f.id === id))
      .filter(Boolean) as Invoice[];

    txs.sort((a, b) => a.date.localeCompare(b.date));
    invs.sort((a, b) => a.date.localeCompare(b.date));

    let currentSeq = seq;
    const newMatches: Match[] = [];

    // Greedy chronological allocation (matching core-api ledger.Allocate)
    for (const t of txs) {
      let free = getTxFree(t);
      for (const f of invs) {
        if (free <= 0.005) break;
        const currentPend = pending([...matches, ...newMatches], f);
        const amt = r2(Math.min(free, currentPend));
        if (amt <= 0.005) continue;

        currentSeq++;
        newMatches.push({
          id: `m${currentSeq}`,
          profileId: p.id,
          invoiceId: f.id,
          txId: t.id,
          opId: null,
          amount: amt,
          date: t.date,
        });
        free = r2(free - amt);
      }
    }

    setSeq(currentSeq);
    setMatches((prev) => [...prev, ...newMatches]);

    // Auto classify sin_clasificar
    setProfiles((prev) => {
      const cur = prev[profileId];
      const updatedTxs = cur.txs.map((t) => {
        if (selectedTxIds.includes(t.id) && t.cat === 'sin_clasificar') {
          return { ...t, cat: t.credit > 0 ? ('cobro_factura' as TxCategory) : ('pago_factura' as TxCategory) };
        }
        return t;
      });
      return { ...prev, [profileId]: { ...cur, txs: updatedTxs } };
    });

    say(
      matchSummary.state === 'ok'
        ? `Conciliado: ${txs.length} movimiento(s) ↔ ${invs.length} factura(s).`
        : 'Abono parcial registrado.'
    );

    setSelectedTxIds([]);
    setSelectedInvIds([]);

    // Call backend API asynchronously
    api.reconcile(profileId, {
      transaction_ids: selectedTxIds,
      invoice_ids: selectedInvIds,
    }).catch(() => {});
  };

  const handleConfirmBridge = (selectedInvoiceId: string) => {
    if (!bridgeTx) return;

    const t = bridgeTx;
    const targetInv = profiles.pj.invoices.find((f) => f.id === selectedInvoiceId);
    if (!targetInv) return;

    const amt = getTxFree(t);
    const newOpId = `o${seq + 1}`;
    const newMatchId = `m${seq + 2}`;
    setSeq((q) => q + 2);

    const op: InterProfileOp = {
      id: newOpId,
      kind: 'pago_por_cuenta',
      date: t.date,
      amount: amt,
      personTxId: t.id,
      companyTxId: null,
      invoiceId: targetInv.id,
      note: `socio pagó ${targetInv.num}`,
    };

    setOps((prev) => [...prev, op]);
    setMatches((prev) => [
      ...prev,
      {
        id: newMatchId,
        profileId: 'pj',
        invoiceId: targetInv.id,
        txId: null,
        opId: op.id,
        amount: amt,
        date: t.date,
      },
    ]);

    // Mark personal tx as puente_socio
    setProfiles((prev) => {
      const pnr = prev.pnr;
      const updatedTxs = pnr.txs.map((x) =>
        x.id === t.id ? { ...x, cat: 'puente_socio' as TxCategory } : x
      );
      return { ...prev, pnr: { ...pnr, txs: updatedTxs } };
    });

    setBridgeTx(null);
    say(
      `Adantech conserva el gasto y el crédito fiscal de ${targetInv.num}; ahora le debe ${fmt(
        amt
      )} Bs al socio.`
    );
  };

  const handleInvoiceCreated = (newInv: Invoice) => {
    setProfiles((prev) => {
      const cur = prev[profileId];
      if (!cur) return prev;
      return {
        ...prev,
        [profileId]: {
          ...cur,
          invoices: [newInv, ...cur.invoices],
        },
      };
    });
    say(`Factura ${newInv.num} (${newInv.party}) registrada exitosamente.`);
  };

  const kpis: KpiValues = useMemo(() => {
    const p = currentProfile;
    const open = (dir: 'venta' | 'compra') => p.invoices.filter((f) => f.dir === dir && getPending(f) > 0.005);
    return {
      bankBalance: r2(p.txs.reduce((s, t) => s + t.credit - t.debit, 0)),
      receivables: openBalance(p.invoices, matches, 'venta'),
      receivablesCount: open('venta').length,
      payables: openBalance(p.invoices, matches, 'compra'),
      payablesCount: open('compra').length,
      monthlyTax: r2(
        computeIVA(p, p.invoices, month).aPagar + computeMuni(p, p.invoices, matches, month).total
      ),
      monthLabel: periodLabel(month),
    };
  }, [currentProfile, matches, month, getPending]);

  const handleExportLedger = async () => {
    const p = currentProfile;
    await downloadXLSX({
      filename: `libro_conciliacion_bancaria_${p.rif}.xlsx`,
      sheetName: 'Conciliación Bancaria',
      columns: BANK_LEDGER_EXCEL_COLUMNS,
      rows: buildBankLedger(p, p.txs, p.invoices, matches, getTxStatus),
    });
    say('Libro de conciliación bancaria exportado en Excel (.xlsx).');
  };

  const handleUpdateDependents = (count: number) => {
    setProfiles((prev) => {
      const pnr = prev.pnr;
      return {
        ...prev,
        pnr: { ...pnr, dependents: count },
      };
    });
  };

  if (!isAppMode) {
    return <LandingPage />;
  }

  return (
    <>
      <AppHeader
        profiles={profileList}
        currentProfile={currentProfile}
        params={params}
        onSwitchProfile={handleSwitchProfile}
        onChangeParams={setParams}
        onOpenUpload={() => setIsUploadOpen(true)}
      />

      <main className="max-w-[1500px] w-full mx-auto px-3 sm:px-4 py-5 space-y-5 flex-1 min-w-0">
        {/* Headline KPIs */}
        <KpiStrip values={kpis} />

        {/* Accounts & statement notes */}
        <StatementNotes profile={currentProfile} />

        {/* Split Screen: Bank Movements and Invoices */}
        <section className="grid lg:grid-cols-2 gap-5 min-w-0">
          <BankPanel
            profile={currentProfile}
            transactions={currentProfile.txs}
            selectedTxIds={selectedTxIds}
            txFilter={txFilter}
            onFilterChange={setTxFilter}
            onToggleSelectTx={handleToggleSelectTx}
            onUpdateCategory={handleUpdateCategory}
            getTxStatus={getTxStatus}
            getTxFree={getTxFree}
            getTxApplied={getTxApplied}
            getSuggestion={getSuggestion}
            onAcceptSuggestion={handleAcceptSuggestion}
            onOpenBridge={(t) => setBridgeTx(t)}
            onOpenUpload={() => setIsUploadOpen(true)}
            onExportLedger={handleExportLedger}
          />

          <InvoicePanel
            profileId={profileId}
            invoices={currentProfile.invoices}
            matches={matches}
            selectedInvIds={selectedInvIds}
            invFilter={invFilter}
            onFilterChange={setInvFilter}
            onToggleSelectInv={handleToggleSelectInv}
            getMatchesOfInvoice={getMatchesOfInvoice}
            onInvoiceCreated={handleInvoiceCreated}
            onToast={say}
          />
        </section>

        {/* Sticky N:M Match Bar */}
        <MatchBar
          selectedTxCount={selectedTxIds.length}
          selectedInvCount={selectedInvIds.length}
          summary={matchSummary}
          onClear={() => {
            setSelectedTxIds([]);
            setSelectedInvIds([]);
          }}
          onReconcile={handleReconcile}
        />

        {/* Close Dashboard (IVA, Municipal, ISLR, Partner Balance, Budget) */}
        <CloseDashboard
          profile={currentProfile}
          invoices={currentProfile.invoices}
          transactions={currentProfile.txs}
          matches={matches}
          ops={ops}
          params={params}
          month={month}
          onMonthChange={setMonth}
          onUpdateDependents={handleUpdateDependents}
          partnerBalance={partnerBalance}
        />

        <footer className="text-[11px] text-slate-500 pt-4 pb-8 border-t border-slate-200 leading-relaxed">
          Movimientos del perfil Personal: filas reales de los estados de cuenta BDV 0102****0935 (abr–sep 2026) y Mercantil 0105****5314 (jun 2026).
          Facturas, perfil PyME, tasa BCV, UT y alícuotas municipales: datos de demostración. Prototipo de referencia; los cálculos oficiales viven en core-api.
        </footer>
      </main>

      {/* Modals and Toasts */}
      <BridgeModal
        isOpen={!!bridgeTx}
        tx={bridgeTx}
        candidates={profiles.pj.invoices.filter((f) => f.dir === 'compra' && getPending(f) > 0.005)}
        txFreeAmount={bridgeTx ? getTxFree(bridgeTx) : 0}
        getPendingAmount={getPending}
        onClose={() => setBridgeTx(null)}
        onConfirm={handleConfirmBridge}
      />

      <StatementUploadModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        profile={currentProfile}
        onSuccess={(res) => {
          say(`Estado de cuenta subido (${res.status}): ${res.file_sha256.slice(0, 12)}...`);
        }}
      />

      <Toast message={toastMessage} />
    </>
  );
}
