import { useState, useEffect, useMemo } from 'react'
import { db } from '../firebase'
import { collection, query, orderBy, onSnapshot, doc, deleteDoc } from 'firebase/firestore'
import { normalizarNomeProduto, formatarCNPJ, normalizarQuantidade, formatarDescricaoProduto } from '../utils/nfceUtils'
import { useConfirm } from '../ConfirmContext'
import './ReceiptsPage.css'

const fmtBRL = (v) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const fmtQtd = (q) => {
  const n = Number(q)
  if (!Number.isFinite(n)) return '1'
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 })
}

const fmtDate = (tsOrStr) => {
  if (!tsOrStr) return '—'
  if (typeof tsOrStr === 'string' && /^\d{4}-\d{2}-\d{2}/.test(tsOrStr)) {
    const [y, m, d] = tsOrStr.slice(0, 10).split('-')
    return `${d}/${m}/${y}`
  }
  const d = tsOrStr.toDate ? tsOrStr.toDate() : new Date(tsOrStr)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export default function ReceiptsPage({ isAdmin, onOpenImport, onBack, onPermissionDenied }) {
  const { confirmDelete } = useConfirm()
  const [tab, setTab] = useState('cupons') // 'cupons' | 'comparador' | 'comparar_compras'
  const [rawTransactions, setRawTransactions] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [compFilter, setCompFilter] = useState('all') // 'all' | 'multi' | 'saved' | 'rose' | 'discounted'
  const [compSort, setCompSort] = useState('count') // 'count' | 'savings' | 'increase' | 'discount' | 'name'
  const [expandedId, setExpandedId] = useState(null)
  const [expandedProduct, setExpandedProduct] = useState(null)
  const [receiptAId, setReceiptAId] = useState('')
  const [receiptBId, setReceiptBId] = useState('')

  useEffect(() => {
    const q = query(collection(db, 'transactions'), orderBy('dueDate', 'desc'))
    const unsub = onSnapshot(q, (snapshot) => {
      setRawTransactions(snapshot.docs.map(d => ({ id: d.id, ...d.data() })))
      setLoading(false)
    }, (err) => {
      console.error('Erro ao carregar lançamentos de cupons:', err)
      setLoading(false)
    })
    return () => unsub()
  }, [])

  // Agrupa transações importadas por receiptId em cupons completos
  const receipts = useMemo(() => {
    const groups = new Map()

    rawTransactions.forEach(tx => {
      if (!tx.receiptId) return

      if (!groups.has(tx.receiptId)) {
        const fallbackDate = tx.dueDate?.toDate
          ? tx.dueDate.toDate().toISOString().slice(0, 10)
          : ''
        groups.set(tx.receiptId, {
          id: tx.receiptId,
          storeName: tx.storeName || 'Estabelecimento',
          cnpj: tx.cnpj || '',
          numeroNota: tx.numeroNota || '',
          origem: tx.origem || 'qr',
          date: tx.receiptDate || fallbackDate,
          account: tx.account || 'pessoal',
          valorTotal: Number(tx.receiptTotal) || 0,
          descontoTotal: Number(tx.receiptDiscount) || 0,
          createdMs: tx.createdAt?.toMillis?.() || tx.dueDate?.toMillis?.() || 0,
          txIds: [],
          itens: []
        })
      }

      const g = groups.get(tx.receiptId)
      g.txIds.push(tx.id)

      if (tx.receiptConsolidated && Array.isArray(tx.receiptItems)) {
        tx.receiptItems.forEach(it => {
          const vTotal = Number(it.valorTotal) || 0
          const desc = Number(it.desconto) || 0
          const qtd = normalizarQuantidade(it.quantidade, it.unidade, it.valorUnitario, vTotal + desc)
          const vUnit = Number(it.valorUnitario) || (qtd > 0 ? (vTotal + desc) / qtd : 0)
          const vUnitLiq = qtd > 0 ? vTotal / qtd : vUnit
          g.itens.push({
            ...it,
            descricao: formatarDescricaoProduto(it.descricao),
            quantidade: qtd,
            valorUnitario: vUnit,
            valorUnitarioLiquido: Math.round(vUnitLiq * 100) / 100,
            desconto: desc,
            valorTotal: vTotal
          })
        })
      } else {
        const un = tx.unidade || 'UN'
        const vTotal = Number(tx.value) || 0
        const desc = Number(tx.desconto) || 0
        const vRealBruto = vTotal + desc
        const vUnit = Number(tx.valorUnit) || vTotal || 0
        const qtd = normalizarQuantidade(tx.qtd, un, vUnit, vRealBruto)
        const vUnitLiq = qtd > 0 ? vTotal / qtd : vUnit
        g.itens.push({
          descricao: formatarDescricaoProduto(tx.description),
          categoria: tx.category || 'Outros',
          quantidade: qtd,
          unidade: un,
          valorUnitario: vUnit,
          valorUnitarioLiquido: Math.round(vUnitLiq * 100) / 100,
          desconto: desc,
          valorTotal: vTotal,
          orderIdx: tx.receiptItemIndex || 0
        })
      }
    })

    return Array.from(groups.values())
      .map(g => {
        g.itens.sort((a, b) => (a.orderIdx || 0) - (b.orderIdx || 0))
        if (!g.valorTotal && g.itens.length > 0) {
          g.valorTotal = Math.round(g.itens.reduce((s, i) => s + (Number(i.valorTotal) || 0), 0) * 100) / 100
        }
        const somaDescItens = Math.round(g.itens.reduce((s, i) => s + (Number(i.desconto) || 0), 0) * 100) / 100
        if (!g.descontoTotal && somaDescItens > 0) {
          g.descontoTotal = somaDescItens
        }
        return g
      })
      .sort((a, b) => b.createdMs - a.createdMs)
  }, [rawTransactions])

  // Inicializa seleção padrão para "Comparar 2 Compras"
  useEffect(() => {
    if (receipts.length >= 2) {
      if (!receiptAId || !receipts.some(r => r.id === receiptAId)) {
        setReceiptAId(receipts[1].id) // Penúltima compra como base
      }
      if (!receiptBId || !receipts.some(r => r.id === receiptBId)) {
        setReceiptBId(receipts[0].id) // Última compra como comparada
      }
    }
  }, [receipts, receiptAId, receiptBId])

  const handleDeleteReceipt = async (receipt) => {
    if (!isAdmin) {
      alert('Apenas administradores podem excluir cupons.')
      return
    }
    await confirmDelete({
      title: 'Excluir cupom fiscal',
      description: 'O cupom e todos os lançamentos vinculados a ele serão removidos permanentemente.',
      itemName: receipt.storeName || 'Cupom Fiscal',
      itemMeta: `${receipt.txIds.length} ${receipt.txIds.length === 1 ? 'lançamento' : 'lançamentos'} • ${fmtBRL(receipt.valorTotal)}`,
      confirmLabel: 'Excluir cupom',
      onConfirm: async () => {
        try {
          const CONCURRENCY = 20
          for (let i = 0; i < receipt.txIds.length; i += CONCURRENCY) {
            const slice = receipt.txIds.slice(i, i + CONCURRENCY)
            await Promise.all(slice.map(txId => deleteDoc(doc(db, 'transactions', txId))))
          }
        } catch (err) {
          console.error('Erro ao excluir cupom:', err)
          if (err?.code === 'permission-denied' || err?.message?.includes('permission')) {
            if (onPermissionDenied) onPermissionDenied()
            alert(
              'Permissão negada pelo Firebase Firestore para excluir lançamentos.\n\n' +
              'Verifique no Firebase Console > Firestore Database > Regras (Rules) se a operação "delete" (ou "write") está liberada para a coleção "transactions".'
            )
          } else {
            alert('Erro ao excluir cupom: ' + err.message)
          }
        }
      }
    })
  }

  // KPIs Gerais
  const stats = useMemo(() => {
    const totalValue = receipts.reduce((s, r) => s + (Number(r.valorTotal) || 0), 0)
    const totalDiscounts = receipts.reduce((s, r) => s + (Number(r.descontoTotal) || 0), 0)
    const totalItems = receipts.reduce((s, r) => s + (r.itens?.length || 0), 0)
    const stores = new Set(receipts.map(r => (r.storeName || '').trim().toUpperCase()).filter(Boolean))
    const discountPct = (totalValue + totalDiscounts) > 0
      ? (totalDiscounts / (totalValue + totalDiscounts)) * 100
      : 0
    return {
      count: receipts.length,
      totalItems,
      totalValue,
      totalDiscounts,
      discountPct,
      storesCount: stores.size
    }
  }, [receipts])

  // Cupons filtrados
  const filteredReceipts = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return receipts
    return receipts.filter(r => {
      const inStore = (r.storeName || '').toLowerCase().includes(term)
      const inItems = (r.itens || []).some(it => (it.descricao || '').toLowerCase().includes(term))
      return inStore || inItems
    })
  }, [receipts, search])

  // Agregação completa do Comparador de Preços (com preço líquido efetivo, descontos e variação vs compra anterior)
  const allProductComparisons = useMemo(() => {
    const map = new Map()

    receipts.forEach(r => {
      const store = r.storeName || 'Estabelecimento'
      const dateStr = r.date || ''
      const dateMs = dateStr ? new Date(dateStr + 'T12:00:00').getTime() : (r.createdMs || 0)

      ;(r.itens || []).forEach(it => {
        const unitBruto = Number(it.valorUnitario) || 0
        const unitLiq = Number(it.valorUnitarioLiquido) || unitBruto
        if (!it.descricao || unitLiq <= 0) return

        const key = normalizarNomeProduto(it.descricao)
        if (!key) return

        if (!map.has(key)) {
          map.set(key, {
            key,
            displayName: it.descricao.trim(),
            unidade: it.unidade || 'UN',
            entries: []
          })
        }

        const desconto = Number(it.desconto) || 0
        const brutoTotal = (Number(it.valorTotal) || 0) + desconto
        const descontoPct = brutoTotal > 0 && desconto > 0 ? (desconto / brutoTotal) * 100 : 0

        map.get(key).entries.push({
          receiptId: r.id,
          store,
          date: dateStr,
          dateMs,
          quantidade: Number(it.quantidade) || 1,
          unidade: it.unidade || 'UN',
          valorUnitario: unitBruto,
          valorUnitarioLiquido: unitLiq,
          desconto,
          descontoPct,
          valorTotal: Number(it.valorTotal) || unitLiq
        })
      })
    })

    return Array.from(map.values()).map(group => {
      // Mais recente primeiro
      const sortedByDate = [...group.entries].sort((a, b) => b.dateMs - a.dateMs)

      // Enriquece cada compra com a variação em relação à compra imediatamente anterior (índice + 1)
      const enrichedEntries = sortedByDate.map((entry, idx) => {
        const prev = sortedByDate[idx + 1]
        if (!prev) {
          return { ...entry, diffUnit: null, diffPct: null, economiaCompra: null }
        }
        const diffUnit = Math.round((entry.valorUnitarioLiquido - prev.valorUnitarioLiquido) * 100) / 100
        const diffPct = prev.valorUnitarioLiquido > 0
          ? (diffUnit / prev.valorUnitarioLiquido) * 100
          : 0
        const economiaCompra = Math.round((prev.valorUnitarioLiquido - entry.valorUnitarioLiquido) * entry.quantidade * 100) / 100
        return { ...entry, diffUnit, diffPct, economiaCompra }
      })

      const minEntry = enrichedEntries.reduce((a, b) => (b.valorUnitarioLiquido < a.valorUnitarioLiquido ? b : a))
      const maxEntry = enrichedEntries.reduce((a, b) => (b.valorUnitarioLiquido > a.valorUnitarioLiquido ? b : a))
      const avgPrice = enrichedEntries.reduce((s, e) => s + e.valorUnitarioLiquido, 0) / enrichedEntries.length
      const totalDescontoProduto = Math.round(enrichedEntries.reduce((s, e) => s + e.desconto, 0) * 100) / 100

      const lastEntry = enrichedEntries[0]
      const prevEntry = enrichedEntries[1] || null

      const diffVsPrevUnit = prevEntry
        ? Math.round((lastEntry.valorUnitarioLiquido - prevEntry.valorUnitarioLiquido) * 100) / 100
        : 0
      const diffVsPrevPct = prevEntry && prevEntry.valorUnitarioLiquido > 0
        ? (diffVsPrevUnit / prevEntry.valorUnitarioLiquido) * 100
        : 0
      // Positivo = economizou na última compra vs penúltima; Negativo = pagou mais caro
      const savingsVsPrevTotal = prevEntry
        ? Math.round((prevEntry.valorUnitarioLiquido - lastEntry.valorUnitarioLiquido) * lastEntry.quantidade * 100) / 100
        : 0

      // Posição do último preço na faixa [min, max] (0% a 100%)
      const rangeSpan = maxEntry.valorUnitarioLiquido - minEntry.valorUnitarioLiquido
      const lastPosPct = rangeSpan > 0.001
        ? Math.min(100, Math.max(0, ((lastEntry.valorUnitarioLiquido - minEntry.valorUnitarioLiquido) / rangeSpan) * 100))
        : 0

      return {
        ...group,
        entries: enrichedEntries,
        count: enrichedEntries.length,
        minEntry,
        maxEntry,
        avgPrice,
        lastEntry,
        prevEntry,
        diffVsPrevUnit,
        diffVsPrevPct,
        savingsVsPrevTotal,
        totalDescontoProduto,
        lastPosPct
      }
    })
  }, [receipts])

  // Resumo analítico do Comparador
  const comparatorSummary = useMemo(() => {
    const comparable = allProductComparisons.filter(p => p.count >= 2)
    const cheaper = comparable.filter(p => p.diffVsPrevUnit < -0.009)
    const pricier = comparable.filter(p => p.diffVsPrevUnit > 0.009)
    const totalSavedLast = cheaper.reduce((s, p) => s + Math.max(0, p.savingsVsPrevTotal), 0)
    const totalExtraLast = pricier.reduce((s, p) => s + Math.abs(Math.min(0, p.savingsVsPrevTotal)), 0)
    const discountedItems = allProductComparisons.filter(p => p.totalDescontoProduto > 0)
    const totalItemDiscounts = discountedItems.reduce((s, p) => s + p.totalDescontoProduto, 0)

    return {
      comparableCount: comparable.length,
      cheaperCount: cheaper.length,
      pricierCount: pricier.length,
      totalSavedLast,
      totalExtraLast,
      discountedCount: discountedItems.length,
      totalItemDiscounts
    }
  }, [allProductComparisons])

  // Lista filtrada e ordenada do Comparador
  const productComparisons = useMemo(() => {
    const term = search.trim().toLowerCase()
    const filtered = allProductComparisons.filter(p => {
      if (compFilter === 'multi' && p.count < 2) return false
      if (compFilter === 'saved' && !(p.count >= 2 && p.diffVsPrevUnit < -0.009)) return false
      if (compFilter === 'rose' && !(p.count >= 2 && p.diffVsPrevUnit > 0.009)) return false
      if (compFilter === 'discounted' && p.totalDescontoProduto <= 0) return false
      if (!term) return true
      return p.displayName.toLowerCase().includes(term) ||
        p.entries.some(e => e.store.toLowerCase().includes(term))
    })

    return filtered.sort((a, b) => {
      if (compSort === 'savings') return a.diffVsPrevPct - b.diffVsPrevPct // mais negativo = maior economia %
      if (compSort === 'increase') return b.diffVsPrevPct - a.diffVsPrevPct // mais positivo = maior alta %
      if (compSort === 'discount') return b.totalDescontoProduto - a.totalDescontoProduto
      if (compSort === 'name') return a.displayName.localeCompare(b.displayName)
      return b.count - a.count || a.displayName.localeCompare(b.displayName)
    })
  }, [allProductComparisons, search, compFilter, compSort])

  // Comparação direta entre 2 Compras (Cupom A vs Cupom B)
  const twoReceiptsDiff = useMemo(() => {
    const rA = receipts.find(r => r.id === receiptAId)
    const rB = receipts.find(r => r.id === receiptBId)
    if (!rA || !rB || rA.id === rB.id) return null

    const mapItems = (rec) => {
      const m = new Map()
      ;(rec.itens || []).forEach(it => {
        const key = normalizarNomeProduto(it.descricao)
        if (!key) return
        if (!m.has(key)) {
          m.set(key, {
            key,
            descricao: it.descricao,
            unidade: it.unidade || 'UN',
            quantidade: Number(it.quantidade) || 1,
            valorUnitarioLiquido: Number(it.valorUnitarioLiquido) || Number(it.valorUnitario) || 0,
            desconto: Number(it.desconto) || 0,
            valorTotal: Number(it.valorTotal) || 0
          })
        }
      })
      return m
    }

    const mapA = mapItems(rA)
    const mapB = mapItems(rB)
    const matches = []

    mapB.forEach((itemB, key) => {
      const itemA = mapA.get(key)
      if (!itemA) return
      const diffUnit = Math.round((itemB.valorUnitarioLiquido - itemA.valorUnitarioLiquido) * 100) / 100
      const diffPct = itemA.valorUnitarioLiquido > 0
        ? (diffUnit / itemA.valorUnitarioLiquido) * 100
        : 0
      const economiaNoItem = Math.round((itemA.valorUnitarioLiquido - itemB.valorUnitarioLiquido) * itemB.quantidade * 100) / 100

      matches.push({
        key,
        descricao: itemB.descricao,
        unidade: itemB.unidade,
        qtdB: itemB.quantidade,
        unitA: itemA.valorUnitarioLiquido,
        unitB: itemB.valorUnitarioLiquido,
        diffUnit,
        diffPct,
        economiaNoItem,
        vencedor: Math.abs(diffUnit) < 0.01 ? 'empate' : diffUnit < 0 ? 'B' : 'A'
      })
    })

    matches.sort((a, b) => a.diffPct - b.diffPct)

    const cheaperInB = matches.filter(m => m.vencedor === 'B').length
    const cheaperInA = matches.filter(m => m.vencedor === 'A').length
    const netSavingsB = Math.round(matches.reduce((s, m) => s + m.economiaNoItem, 0) * 100) / 100
    const baseEquivalentCost = matches.reduce((s, m) => s + m.unitA * m.qtdB, 0)
    const netSavingsPct = baseEquivalentCost > 0 ? (netSavingsB / baseEquivalentCost) * 100 : 0

    return {
      rA,
      rB,
      matches,
      cheaperInB,
      cheaperInA,
      netSavingsB,
      netSavingsPct
    }
  }, [receipts, receiptAId, receiptBId])

  return (
    <div className="receipts-page">
      {/* Header */}
      <div className="reports-page-header">
        <div className="settings-page-title-group">
          <button type="button" className="btn-sm secondary" onClick={onBack}>
            <i className="ti ti-arrow-left" aria-hidden="true" /> Voltar
          </button>
          <div>
            <h1 className="settings-page-title">Cupons Fiscais & Comparador</h1>
            <p className="settings-page-subtitle">
              Histórico completo de compras, descontos obtidos e análise de economia entre mercados.
            </p>
          </div>
        </div>

        <button
          type="button"
          className="btn-save"
          onClick={onOpenImport}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
        >
          <i className="ti ti-qrcode" aria-hidden="true" />
          Importar Cupom Fiscal
        </button>
      </div>

      {/* KPI Cards */}
      <div className="summary-grid">
        <div className="sum-card accent-green">
          <div className="sum-card-head">
            <span className="sum-label">Descontos Obtidos</span>
            <span className="sum-icon-badge green"><i className="ti ti-discount-2" aria-hidden="true" /></span>
          </div>
          <div className="sum-val green">{fmtBRL(stats.totalDiscounts)}</div>
          <div className="sum-sub">
            {stats.discountPct > 0 ? `${stats.discountPct.toFixed(1)}% de economia direta` : `${stats.count} cupom(ns) salvo(s)`}
          </div>
        </div>

        <div className="sum-card accent-blue">
          <div className="sum-card-head">
            <span className="sum-label">Itens Registrados</span>
            <span className="sum-icon-badge blue"><i className="ti ti-shopping-cart" aria-hidden="true" /></span>
          </div>
          <div className="sum-val blue">{stats.totalItems}</div>
          <div className="sum-sub">{comparatorSummary.comparableCount} produto(s) comparável(is)</div>
        </div>

        <div className="sum-card accent-red">
          <div className="sum-card-head">
            <span className="sum-label">Total em Cupons</span>
            <span className="sum-icon-badge red"><i className="ti ti-cash" aria-hidden="true" /></span>
          </div>
          <div className="sum-val red">{fmtBRL(stats.totalValue)}</div>
          <div className="sum-sub">{stats.count} {stats.count === 1 ? 'nota importada' : 'notas importadas'}</div>
        </div>

        <div className="sum-card accent-amber">
          <div className="sum-card-head">
            <span className="sum-label">Estabelecimentos</span>
            <span className="sum-icon-badge amber"><i className="ti ti-building-store" aria-hidden="true" /></span>
          </div>
          <div className="sum-val amber">{stats.storesCount}</div>
          <div className="sum-sub">Mercados e lojas</div>
        </div>
      </div>

      {/* Main Card with Sub-tabs */}
      <div className="settings-page-card">
        <div className="receipts-toolbar">
          <div className="receipts-subtabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'cupons'}
              className={`receipts-subtab${tab === 'cupons' ? ' active' : ''}`}
              onClick={() => setTab('cupons')}
            >
              <i className="ti ti-receipt-2" aria-hidden="true" />
              Cupons ({receipts.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'comparador'}
              className={`receipts-subtab${tab === 'comparador' ? ' active' : ''}`}
              onClick={() => setTab('comparador')}
            >
              <i className="ti ti-arrows-diff" aria-hidden="true" />
              Comparador ({allProductComparisons.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'comparar_compras'}
              className={`receipts-subtab${tab === 'comparar_compras' ? ' active' : ''}`}
              onClick={() => setTab('comparar_compras')}
            >
              <i className="ti ti-scale" aria-hidden="true" />
              Compra vs Compra
            </button>
          </div>

          {tab !== 'comparar_compras' && (
            <div className="receipts-search-wrap">
              <div className="receipts-search-box">
                <i className="ti ti-search" aria-hidden="true" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder={tab === 'cupons' ? 'Buscar loja ou produto...' : 'Buscar produto ou mercado...'}
                />
              </div>
            </div>
          )}
        </div>

        <div className="settings-page-body">
          {loading ? (
            <div className="empty-state">
              <i className="ti ti-loader loading-spinner" aria-hidden="true" />
              Carregando cupons fiscais...
            </div>
          ) : tab === 'cupons' ? (
            filteredReceipts.length === 0 ? (
              <div className="empty-state">
                <i className="ti ti-qrcode" aria-hidden="true" />
                <div>Nenhum cupom fiscal importado ainda.</div>
                <button
                  type="button"
                  className="btn-sm primary"
                  style={{ marginTop: 12 }}
                  onClick={onOpenImport}
                >
                  <i className="ti ti-plus" aria-hidden="true" /> Importar Primeiro Cupom
                </button>
              </div>
            ) : (
              <div className="receipt-history-list">
                {filteredReceipts.map(r => {
                  const isOpen = expandedId === r.id
                  const itens = r.itens || []
                  const recDiscPct = (r.valorTotal + r.descontoTotal) > 0 && r.descontoTotal > 0
                    ? (r.descontoTotal / (r.valorTotal + r.descontoTotal)) * 100
                    : 0
                  return (
                    <div key={r.id} className="receipt-history-card">
                      <div
                        className="receipt-history-head"
                        onClick={() => setExpandedId(isOpen ? null : r.id)}
                      >
                        <div className="receipt-history-main">
                          <span className="receipt-store-icon">
                            <i className="ti ti-building-store" aria-hidden="true" />
                          </span>
                          <div className="receipt-history-info">
                            <div className="receipt-store-row">
                              <strong className="receipt-store-name">{r.storeName || 'Estabelecimento'}</strong>
                              <span className="receipt-meta-pill">
                                {r.account === 'construcao' ? 'Construção' : 'Pessoal'}
                              </span>
                              {r.origem && (
                                <span className="receipt-meta-pill subtle">
                                  {r.origem === 'foto' ? 'Foto IA' : r.origem === 'xml' ? 'XML' : 'QR / SEFAZ'}
                                </span>
                              )}
                            </div>
                            <span className="receipt-history-sub">
                              {fmtDate(r.date)} • {itens.length} {itens.length === 1 ? 'item' : 'itens'}
                              {r.cnpj ? ` • CNPJ ${formatarCNPJ(r.cnpj)}` : ''}
                              {r.numeroNota ? ` • NF ${r.numeroNota}` : ''}
                            </span>
                          </div>
                        </div>

                        <div className="receipt-history-right">
                          <div className="receipt-history-val">
                            <strong>{fmtBRL(r.valorTotal)}</strong>
                            {r.descontoTotal > 0 && (
                              <span className="receipt-history-disc">
                                −{fmtBRL(r.descontoTotal)} ({recDiscPct.toFixed(1)}% desc.)
                              </span>
                            )}
                          </div>
                          <div className="actions" onClick={e => e.stopPropagation()}>
                            <button
                              type="button"
                              className="act-btn"
                              title={isOpen ? 'Recolher itens' : 'Ver itens'}
                              onClick={() => setExpandedId(isOpen ? null : r.id)}
                            >
                              <i className={isOpen ? 'ti ti-chevron-up' : 'ti ti-chevron-down'} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="act-btn danger"
                              title={isAdmin ? 'Excluir cupom' : 'Apenas administradores'}
                              disabled={!isAdmin}
                              onClick={() => handleDeleteReceipt(r)}
                            >
                              <i className="ti ti-trash" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="receipt-history-items">
                          {itens.length === 0 ? (
                            <p className="receipt-no-items">Cupom consolidado sem itens detalhados.</p>
                          ) : (
                            <>
                              {/* Desktop Table */}
                              <div className="receipt-desktop-table">
                                <table className="receipt-mini-table">
                                  <thead>
                                    <tr>
                                      <th>Produto</th>
                                      <th>Categoria</th>
                                      <th className="num">Qtd.</th>
                                      <th className="num">Unit. Tabela</th>
                                      <th className="num">Desconto</th>
                                      <th className="num">Unit. Líq.</th>
                                      <th className="num">Subtotal</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {itens.map((it, idx) => {
                                      const bruto = (Number(it.valorTotal) || 0) + (Number(it.desconto) || 0)
                                      const discPct = bruto > 0 && it.desconto > 0 ? (it.desconto / bruto) * 100 : 0
                                      return (
                                        <tr key={idx}>
                                          <td className="bold-col">{it.descricao}</td>
                                          <td>{it.categoria || 'Outros'}</td>
                                          <td className="num">{fmtQtd(it.quantidade)} {it.unidade || 'UN'}</td>
                                          <td className="num">{fmtBRL(it.valorUnitario)}</td>
                                          <td className="num">
                                            {it.desconto > 0 ? (
                                              <span className="comp-disc-pill">
                                                −{fmtBRL(it.desconto)} ({discPct.toFixed(0)}%)
                                              </span>
                                            ) : '—'}
                                          </td>
                                          <td className="num bold-col">{fmtBRL(it.valorUnitarioLiquido)}</td>
                                          <td className="num bold-col">{fmtBRL(it.valorTotal)}</td>
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                </table>
                              </div>

                              {/* Mobile Cards (Zero Horizontal Scroll) */}
                              <div className="receipt-mobile-cards">
                                {itens.map((it, idx) => {
                                  const bruto = (Number(it.valorTotal) || 0) + (Number(it.desconto) || 0)
                                  const discPct = bruto > 0 && it.desconto > 0 ? (it.desconto / bruto) * 100 : 0
                                  return (
                                    <div key={idx} className="rm-item-card">
                                      <div className="rm-item-top">
                                        <strong className="rm-item-name">{it.descricao}</strong>
                                        <strong className="rm-item-total">{fmtBRL(it.valorTotal)}</strong>
                                      </div>
                                      <div className="rm-item-bottom">
                                        <span className="rm-item-calc">
                                          {fmtQtd(it.quantidade)} {it.unidade || 'UN'} × {fmtBRL(it.valorUnitarioLiquido)}
                                          {it.desconto > 0 && (
                                            <span className="rm-item-strike"> ({fmtBRL(it.valorUnitario)})</span>
                                          )}
                                        </span>
                                        <div className="rm-item-badges">
                                          <span className="receipt-meta-pill subtle">{it.categoria || 'Outros'}</span>
                                          {it.desconto > 0 && (
                                            <span className="comp-disc-pill">
                                              −{fmtBRL(it.desconto)} ({discPct.toFixed(0)}%)
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  )
                                })}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          ) : tab === 'comparador' ? (
            /* TAB 2: COMPARADOR DE PREÇOS APRIMORADO */
            <div className="comparator-section">
              {/* Resumo de Economia / Alta / Descontos */}
              <div className="comp-insights-strip">
                <div className="comp-insight green">
                  <i className="ti ti-trending-down" aria-hidden="true" />
                  <div>
                    <span>Mais baratos na última compra</span>
                    <strong>
                      {comparatorSummary.cheaperCount} {comparatorSummary.cheaperCount === 1 ? 'produto' : 'produtos'}
                      {comparatorSummary.totalSavedLast > 0 ? ` • Economia de ${fmtBRL(comparatorSummary.totalSavedLast)}` : ''}
                    </strong>
                  </div>
                </div>
                <div className="comp-insight red">
                  <i className="ti ti-trending-up" aria-hidden="true" />
                  <div>
                    <span>Subiram na última compra</span>
                    <strong>
                      {comparatorSummary.pricierCount} {comparatorSummary.pricierCount === 1 ? 'produto' : 'produtos'}
                      {comparatorSummary.totalExtraLast > 0 ? ` • +${fmtBRL(comparatorSummary.totalExtraLast)} a mais` : ''}
                    </strong>
                  </div>
                </div>
                <div className="comp-insight blue">
                  <i className="ti ti-discount-2" aria-hidden="true" />
                  <div>
                    <span>Itens com desconto</span>
                    <strong>
                      {comparatorSummary.discountedCount} {comparatorSummary.discountedCount === 1 ? 'item' : 'itens'}
                      {comparatorSummary.totalItemDiscounts > 0 ? ` • −${fmtBRL(comparatorSummary.totalItemDiscounts)}` : ''}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Filtros & Ordenação */}
              <div className="comp-controls-bar">
                <div className="filter-pills">
                  {[
                    { key: 'all', label: 'Todos' },
                    { key: 'multi', label: `2+ compras (${comparatorSummary.comparableCount})` },
                    { key: 'saved', label: `Economia (${comparatorSummary.cheaperCount})` },
                    { key: 'rose', label: `Subiram (${comparatorSummary.pricierCount})` },
                    { key: 'discounted', label: `Com desconto (${comparatorSummary.discountedCount})` },
                  ].map(f => (
                    <button
                      key={f.key}
                      type="button"
                      className={`filter-btn${compFilter === f.key ? ' active' : ''}`}
                      onClick={() => setCompFilter(f.key)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="comp-sort-wrap">
                  <label htmlFor="comp-sort">Ordenar:</label>
                  <select id="comp-sort" value={compSort} onChange={e => setCompSort(e.target.value)}>
                    <option value="count">Mais comprados</option>
                    <option value="savings">Maior economia (%)</option>
                    <option value="increase">Maior alta (%)</option>
                    <option value="discount">Maior desconto (R$)</option>
                    <option value="name">A–Z</option>
                  </select>
                </div>
              </div>

              {productComparisons.length === 0 ? (
                <div className="empty-state">
                  <i className="ti ti-arrows-diff" aria-hidden="true" />
                  <div>Nenhum produto encontrado com este filtro.</div>
                </div>
              ) : (
                <div className="comparator-list">
                  {productComparisons.map(prod => {
                    const isOpen = expandedProduct === prod.key
                    const hasPrev = Boolean(prod.prevEntry)
                    const isCheaper = hasPrev && prod.diffVsPrevUnit < -0.009
                    const isPricier = hasPrev && prod.diffVsPrevUnit > 0.009

                    return (
                      <div key={prod.key} className="comparator-card">
                        <div
                          className="comparator-head"
                          onClick={() => setExpandedProduct(isOpen ? null : prod.key)}
                        >
                          <div className="comparator-title-col">
                            <div className="comparator-name-row">
                              <strong>{prod.displayName}</strong>
                              <span className="receipt-meta-pill subtle">
                                {prod.count} {prod.count === 1 ? 'compra' : 'compras'} • {prod.unidade}
                              </span>

                              {isCheaper && (
                                <span className="comparator-delta down">
                                  ↓ Economizou {fmtBRL(Math.abs(prod.diffVsPrevUnit))}/un ({Math.abs(prod.diffVsPrevPct).toFixed(1)}%)
                                </span>
                              )}
                              {isPricier && (
                                <span className="comparator-delta up">
                                  ↑ Subiu +{fmtBRL(prod.diffVsPrevUnit)}/un (+{prod.diffVsPrevPct.toFixed(1)}%)
                                </span>
                              )}
                              {hasPrev && !isCheaper && !isPricier && (
                                <span className="comparator-delta neutral">
                                  = Mesmo preço da anterior
                                </span>
                              )}
                              {prod.totalDescontoProduto > 0 && (
                                <span className="comp-disc-pill">
                                  <i className="ti ti-discount-2" aria-hidden="true" /> −{fmtBRL(prod.totalDescontoProduto)} desc.
                                </span>
                              )}
                            </div>

                            <span className="comparator-sub">
                              Melhor preço líquido em <strong>{prod.minEntry.store}</strong> ({fmtDate(prod.minEntry.date)})
                              {prod.savingsVsPrevTotal > 0.01 && (
                                <> • <strong className="text-green">Economia de {fmtBRL(prod.savingsVsPrevTotal)} na última compra</strong></>
                              )}
                            </span>

                            {prod.count >= 2 && prod.maxEntry.valorUnitarioLiquido > prod.minEntry.valorUnitarioLiquido && (
                              <div className="comp-range-wrap" title="Posição do último preço entre o menor e o maior histórico">
                                <span className="comp-range-min">{fmtBRL(prod.minEntry.valorUnitarioLiquido)}</span>
                                <div className="comp-range-bar">
                                  <div className="comp-range-marker" style={{ left: `${prod.lastPosPct}%` }} />
                                </div>
                                <span className="comp-range-max">{fmtBRL(prod.maxEntry.valorUnitarioLiquido)}</span>
                              </div>
                            )}
                          </div>

                          <div className="comparator-metrics">
                            <div className="comp-metric">
                              <span>Menor</span>
                              <strong className="green">{fmtBRL(prod.minEntry.valorUnitarioLiquido)}</strong>
                            </div>
                            {hasPrev && (
                              <div className="comp-metric">
                                <span>Anterior</span>
                                <strong>{fmtBRL(prod.prevEntry.valorUnitarioLiquido)}</strong>
                              </div>
                            )}
                            <div className="comp-metric">
                              <span>Último</span>
                              <strong className={isCheaper ? 'green' : isPricier ? 'red' : 'blue'}>
                                {fmtBRL(prod.lastEntry.valorUnitarioLiquido)}
                              </strong>
                            </div>
                            <div className="comp-metric">
                              <span>Médio</span>
                              <strong className="blue">{fmtBRL(prod.avgPrice)}</strong>
                            </div>
                            <i className={isOpen ? 'ti ti-chevron-up' : 'ti ti-chevron-down'} aria-hidden="true" />
                          </div>
                        </div>

                        {isOpen && (
                          <div className="receipt-history-items">
                            <div className="receipt-desktop-table">
                              <table className="receipt-mini-table">
                                <thead>
                                  <tr>
                                    <th>Data</th>
                                    <th>Estabelecimento</th>
                                    <th className="num">Qtd.</th>
                                    <th className="num">Unit. Tabela</th>
                                    <th className="num">Desconto</th>
                                    <th className="num">Unit. Líq.</th>
                                    <th className="num">vs Anterior</th>
                                    <th className="num">Total Pago</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {prod.entries.map((e, idx) => {
                                    const isBest = prod.count > 1 && Math.abs(e.valorUnitarioLiquido - prod.minEntry.valorUnitarioLiquido) < 0.005
                                    return (
                                      <tr key={idx}>
                                        <td>{fmtDate(e.date)}</td>
                                        <td className="bold-col">
                                          {e.store}
                                          {isBest && <span className="comp-best-tag">Menor preço</span>}
                                        </td>
                                        <td className="num">{fmtQtd(e.quantidade)} {e.unidade}</td>
                                        <td className="num">{fmtBRL(e.valorUnitario)}</td>
                                        <td className="num">
                                          {e.desconto > 0 ? (
                                            <span className="comp-disc-pill">
                                              −{fmtBRL(e.desconto)} ({e.descontoPct.toFixed(0)}%)
                                            </span>
                                          ) : '—'}
                                        </td>
                                        <td className="num bold-col">{fmtBRL(e.valorUnitarioLiquido)}</td>
                                        <td className="num">
                                          {e.diffPct === null ? (
                                            <span className="comp-first-tag">1ª compra</span>
                                          ) : Math.abs(e.diffUnit) < 0.01 ? (
                                            <span className="comp-first-tag">Igual</span>
                                          ) : e.diffUnit < 0 ? (
                                            <span className="comparator-delta down">
                                              ↓ {Math.abs(e.diffPct).toFixed(1)}% ({fmtBRL(e.economiaCompra)})
                                            </span>
                                          ) : (
                                            <span className="comparator-delta up">
                                              ↑ +{e.diffPct.toFixed(1)}% (+{fmtBRL(Math.abs(e.economiaCompra))})
                                            </span>
                                          )}
                                        </td>
                                        <td className="num bold-col">{fmtBRL(e.valorTotal)}</td>
                                      </tr>
                                    )
                                  })}
                                </tbody>
                              </table>
                            </div>

                            <div className="receipt-mobile-cards">
                              {prod.entries.map((e, idx) => {
                                const isBest = prod.count > 1 && Math.abs(e.valorUnitarioLiquido - prod.minEntry.valorUnitarioLiquido) < 0.005
                                return (
                                  <div key={idx} className="rm-item-card">
                                    <div className="rm-item-top">
                                      <div className="rm-item-name">
                                        <strong>{e.store}</strong>
                                        {isBest && <span className="comp-best-tag">Menor preço</span>}
                                      </div>
                                      <strong className="rm-item-total">{fmtBRL(e.valorUnitarioLiquido)}/{e.unidade}</strong>
                                    </div>
                                    <div className="rm-item-bottom">
                                      <span className="rm-item-calc">
                                        {fmtDate(e.date)} • {fmtQtd(e.quantidade)} {e.unidade} • Total {fmtBRL(e.valorTotal)}
                                      </span>
                                      <div className="rm-item-badges">
                                        {e.desconto > 0 && (
                                          <span className="comp-disc-pill">−{fmtBRL(e.desconto)} ({e.descontoPct.toFixed(0)}%)</span>
                                        )}
                                        {e.diffPct !== null && Math.abs(e.diffUnit) >= 0.01 && (
                                          <span className={`comparator-delta ${e.diffUnit < 0 ? 'down' : 'up'}`}>
                                            {e.diffUnit < 0 ? '↓' : '↑'} {e.diffUnit < 0 ? '' : '+'}{Math.abs(e.diffPct).toFixed(1)}%
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            /* TAB 3: COMPRA VS COMPRA (CUPOM A VS CUPOM B) */
            <div className="compare-two-section">
              {receipts.length < 2 ? (
                <div className="empty-state">
                  <i className="ti ti-scale" aria-hidden="true" />
                  <div>Importe pelo menos 2 cupons fiscais para comparar uma compra diretamente com outra.</div>
                </div>
              ) : (
                <>
                  <div className="compare-two-selectors">
                    <div className="form-group">
                      <label htmlFor="cmp-a">Compra A (Base / Anterior)</label>
                      <select id="cmp-a" value={receiptAId} onChange={e => setReceiptAId(e.target.value)}>
                        {receipts.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.storeName} — {fmtDate(r.date)} ({fmtBRL(r.valorTotal)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="compare-vs-badge">VS</div>
                    <div className="form-group">
                      <label htmlFor="cmp-b">Compra B (Comparada / Atual)</label>
                      <select id="cmp-b" value={receiptBId} onChange={e => setReceiptBId(e.target.value)}>
                        {receipts.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.storeName} — {fmtDate(r.date)} ({fmtBRL(r.valorTotal)})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {!twoReceiptsDiff ? (
                    <div className="empty-state">
                      <i className="ti ti-arrows-left-right" aria-hidden="true" />
                      <div>Selecione dois cupons diferentes para comparar.</div>
                    </div>
                  ) : twoReceiptsDiff.matches.length === 0 ? (
                    <div className="empty-state">
                      <i className="ti ti-search-off" aria-hidden="true" />
                      <div>Nenhum produto em comum encontrado entre essas duas compras.</div>
                    </div>
                  ) : (
                    <>
                      <div className="comp-insights-strip">
                        <div className={`comp-insight ${twoReceiptsDiff.netSavingsB >= 0 ? 'green' : 'red'}`}>
                          <i className={twoReceiptsDiff.netSavingsB >= 0 ? 'ti ti-pig-money' : 'ti ti-trending-up'} aria-hidden="true" />
                          <div>
                            <span>{twoReceiptsDiff.netSavingsB >= 0 ? 'Economia na Compra B' : 'Aumento na Compra B'}</span>
                            <strong>
                              {twoReceiptsDiff.netSavingsB >= 0 ? '−' : '+'}
                              {fmtBRL(Math.abs(twoReceiptsDiff.netSavingsB))} ({Math.abs(twoReceiptsDiff.netSavingsPct).toFixed(1)}%)
                            </strong>
                          </div>
                        </div>
                        <div className="comp-insight blue">
                          <i className="ti ti-list-check" aria-hidden="true" />
                          <div>
                            <span>Itens em comum</span>
                            <strong>{twoReceiptsDiff.matches.length} produtos comparados</strong>
                          </div>
                        </div>
                        <div className="comp-insight green">
                          <i className="ti ti-trophy" aria-hidden="true" />
                          <div>
                            <span>Placar de melhores preços</span>
                            <strong>
                              {twoReceiptsDiff.cheaperInB} na Compra B • {twoReceiptsDiff.cheaperInA} na Compra A
                            </strong>
                          </div>
                        </div>
                      </div>

                      <div className="receipt-history-items" style={{ border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)' }}>
                        <div className="receipt-desktop-table">
                          <table className="receipt-mini-table">
                            <thead>
                              <tr>
                                <th>Produto</th>
                                <th className="num">Compra A ({twoReceiptsDiff.rA.storeName.slice(0, 14)})</th>
                                <th className="num">Compra B ({twoReceiptsDiff.rB.storeName.slice(0, 14)})</th>
                                <th className="num">Dif. Unit.</th>
                                <th className="num">Variação</th>
                                <th className="num">Impacto na Compra B</th>
                              </tr>
                            </thead>
                            <tbody>
                              {twoReceiptsDiff.matches.map(m => (
                                <tr key={m.key}>
                                  <td className="bold-col">
                                    {m.descricao}
                                    <span className="report-cat-count"> ({fmtQtd(m.qtdB)} {m.unidade})</span>
                                  </td>
                                  <td className="num">{fmtBRL(m.unitA)}</td>
                                  <td className="num bold-col">{fmtBRL(m.unitB)}</td>
                                  <td className="num">
                                    {Math.abs(m.diffUnit) < 0.01
                                      ? '—'
                                      : `${m.diffUnit > 0 ? '+' : '−'}${fmtBRL(Math.abs(m.diffUnit))}`}
                                  </td>
                                  <td className="num">
                                    {Math.abs(m.diffUnit) < 0.01 ? (
                                      <span className="comp-first-tag">Igual</span>
                                    ) : m.diffUnit < 0 ? (
                                      <span className="comparator-delta down">↓ {Math.abs(m.diffPct).toFixed(1)}%</span>
                                    ) : (
                                      <span className="comparator-delta up">↑ +{m.diffPct.toFixed(1)}%</span>
                                    )}
                                  </td>
                                  <td className="num">
                                    {Math.abs(m.economiaNoItem) < 0.01 ? (
                                      '—'
                                    ) : m.economiaNoItem > 0 ? (
                                      <strong className="text-green">Economizou {fmtBRL(m.economiaNoItem)}</strong>
                                    ) : (
                                      <strong className="text-red">+{fmtBRL(Math.abs(m.economiaNoItem))}</strong>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="receipt-mobile-cards">
                          {twoReceiptsDiff.matches.map(m => (
                            <div key={m.key} className="rm-item-card">
                              <div className="rm-item-top">
                                <strong className="rm-item-name">
                                  {m.descricao} <span className="report-cat-count">({fmtQtd(m.qtdB)} {m.unidade})</span>
                                </strong>
                                {Math.abs(m.diffUnit) >= 0.01 && (
                                  <span className={`comparator-delta ${m.diffUnit < 0 ? 'down' : 'up'}`}>
                                    {m.diffUnit < 0 ? '↓' : '↑'} {m.diffUnit < 0 ? '' : '+'}{Math.abs(m.diffPct).toFixed(1)}%
                                  </span>
                                )}
                              </div>
                              <div className="rm-compare-grid">
                                <div>
                                  <span>Compra A</span>
                                  <strong>{fmtBRL(m.unitA)}</strong>
                                </div>
                                <div>
                                  <span>Compra B</span>
                                  <strong>{fmtBRL(m.unitB)}</strong>
                                </div>
                                <div>
                                  <span>Impacto</span>
                                  {Math.abs(m.economiaNoItem) < 0.01 ? (
                                    <strong>Igual</strong>
                                  ) : m.economiaNoItem > 0 ? (
                                    <strong className="text-green">−{fmtBRL(m.economiaNoItem)}</strong>
                                  ) : (
                                    <strong className="text-red">+{fmtBRL(Math.abs(m.economiaNoItem))}</strong>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
