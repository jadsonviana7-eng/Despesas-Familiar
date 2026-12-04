import { useState, useEffect, useMemo, useRef } from 'react'
import { db } from '../firebase'
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore'
import { useCategories } from '../CategoriesContext'
import jsPDF from 'jspdf'
import html2canvas from 'html2canvas'
import Papa from 'papaparse'
import './ReportsPage.css'

const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril',
  'Maio', 'Junho', 'Julho', 'Agosto',
  'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

const fmtMoney = (v) =>
  (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fmtQtd = (q) => {
  const n = Number(q)
  if (!Number.isFinite(n)) return '1'
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 })
}

const fmtDate = (ts) => {
  if (!ts) return '—'
  const d = ts.toDate ? ts.toDate() : new Date(ts)
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

const toJsDate = (ts) => {
  if (!ts) return null
  return ts.toDate ? ts.toDate() : new Date(ts)
}

export default function ReportsPage({ activeUser, defaultAccount = 'pessoal', onBack }) {
  const { getCategoryMeta } = useCategories()
  const today = new Date()

  // Filter states
  const [account, setAccount] = useState(defaultAccount)
  const [periodMode, setPeriodMode] = useState('month') // 'month' | 'year' | 'custom' | 'all'
  const [selMonth, setSelMonth] = useState(today.getMonth())
  const [selYear, setSelYear] = useState(today.getFullYear())
  const [startDate, setStartDate] = useState(
    new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10)
  )
  const [endDate, setEndDate] = useState(
    new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().slice(0, 10)
  )
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')

  // Section toggles
  const [includeSummary, setIncludeSummary] = useState(true)
  const [includeCategories, setIncludeCategories] = useState(true)
  const [includeTable, setIncludeTable] = useState(true)

  // Data
  const [allTransactions, setAllTransactions] = useState([])
  const [loading, setLoading] = useState(true)
  const [exportingPdf, setExportingPdf] = useState(false)
  const reportSheetRef = useRef(null)

  useEffect(() => {
    const q = query(collection(db, 'transactions'), orderBy('dueDate', 'asc'))
    const unsub = onSnapshot(q, (snapshot) => {
      setAllTransactions(snapshot.docs.map(d => ({ id: d.id, ...d.data() })))
      setLoading(false)
    }, (err) => {
      console.error('Erro ao carregar lançamentos para relatório:', err)
      setLoading(false)
    })
    return () => unsub()
  }, [])

  // Reset type/status/category when switching account
  useEffect(() => {
    setTypeFilter('all')
    setStatusFilter('all')
    setCategoryFilter('all')
  }, [account])

  // Available years from data + current year
  const availableYears = useMemo(() => {
    const yrs = new Set([today.getFullYear(), today.getFullYear() - 1, today.getFullYear() + 1])
    allTransactions.forEach(t => {
      const d = toJsDate(t.dueDate)
      if (d && !isNaN(d.getTime())) yrs.add(d.getFullYear())
    })
    return Array.from(yrs).sort((a, b) => b - a)
  }, [allTransactions])

  // Account-filtered & status-enriched transactions
  const accountTransactions = useMemo(() => {
    const now = new Date()
    return allTransactions
      .filter(t => {
        if (account === 'pessoal') return !t.account || t.account === 'pessoal'
        return t.account === account
      })
      .map(t => {
        if (t.status === 'pago') return { ...t, effStatus: 'pago' }
        const due = toJsDate(t.dueDate)
        return { ...t, effStatus: due && due < now ? 'atrasado' : 'pendente' }
      })
  }, [allTransactions, account])

  // Categories available for dropdown
  const availableCategories = useMemo(() => {
    return Array.from(new Set(accountTransactions.map(t => t.category).filter(Boolean))).sort()
  }, [accountTransactions])

  // Filtered transactions for the report
  const reportData = useMemo(() => {
    return accountTransactions.filter(t => {
      const d = toJsDate(t.dueDate)
      if (periodMode === 'month') {
        if (!d || d.getFullYear() !== selYear || d.getMonth() !== selMonth) return false
      } else if (periodMode === 'year') {
        if (!d || d.getFullYear() !== selYear) return false
      } else if (periodMode === 'custom') {
        if (!d) return false
        if (startDate) {
          const s = new Date(startDate + 'T00:00:00')
          if (d < s) return false
        }
        if (endDate) {
          const e = new Date(endDate + 'T23:59:59')
          if (d > e) return false
        }
      }

      if (account === 'pessoal') {
        if (typeFilter !== 'all' && t.type !== typeFilter) return false
        if (statusFilter !== 'all' && t.effStatus !== statusFilter) return false
      }

      if (categoryFilter !== 'all' && (t.category || 'Outros') !== categoryFilter) return false
      return true
    })
  }, [accountTransactions, periodMode, selMonth, selYear, startDate, endDate, account, typeFilter, statusFilter, categoryFilter])

  // Summary metrics
  const metrics = useMemo(() => {
    const receitas = reportData.filter(t => t.type === 'receita')
    const despesas = reportData.filter(t => t.type === 'despesa')
    const totalReceitas = receitas.reduce((s, t) => s + (t.value || 0), 0)
    const totalDespesas = despesas.reduce((s, t) => s + (t.value || 0), 0)
    const saldo = totalReceitas - totalDespesas
    const pendentes = despesas.filter(t => t.effStatus !== 'pago')
    const totalPendente = pendentes.reduce((s, t) => s + (t.value || 0), 0)
    const atrasados = reportData.filter(t => t.effStatus === 'atrasado').length
    const pagos = reportData.filter(t => t.effStatus === 'pago').length
    const ticketMedio = despesas.length > 0 ? totalDespesas / despesas.length : 0

    return {
      totalReceitas,
      totalDespesas,
      saldo,
      totalPendente,
      qtdReceitas: receitas.length,
      qtdDespesas: despesas.length,
      qtdPendentes: pendentes.length,
      atrasados,
      pagos,
      ticketMedio,
    }
  }, [reportData])

  // Category breakdown (expenses primarily, or receitas if filtered to receita)
  const categoryBreakdown = useMemo(() => {
    const targetType = account === 'construcao'
      ? 'despesa'
      : typeFilter === 'receita'
        ? 'receita'
        : 'despesa'

    const list = reportData.filter(t => t.type === targetType)
    const total = list.reduce((s, t) => s + (t.value || 0), 0)
    const map = {}
    list.forEach(t => {
      const cat = t.category || 'Outros'
      if (!map[cat]) map[cat] = { name: cat, value: 0, count: 0 }
      map[cat].value += (t.value || 0)
      map[cat].count += 1
    })

    const rows = Object.values(map)
      .sort((a, b) => b.value - a.value)
      .map(r => ({
        ...r,
        pct: total > 0 ? (r.value / total) * 100 : 0,
        color: getCategoryMeta(targetType, r.name).color,
      }))

    return { targetType, total, rows }
  }, [reportData, account, typeFilter, getCategoryMeta])

  const periodLabel = useMemo(() => {
    if (periodMode === 'month') return `${MONTHS[selMonth]} de ${selYear}`
    if (periodMode === 'year') return `Ano de ${selYear}`
    if (periodMode === 'custom') {
      const s = startDate ? startDate.split('-').reverse().join('/') : 'Início'
      const e = endDate ? endDate.split('-').reverse().join('/') : 'Hoje'
      return `${s} a ${e}`
    }
    return 'Todo o período'
  }, [periodMode, selMonth, selYear, startDate, endDate])

  const accountTitle = account === 'construcao' ? 'Construção' : 'Finanças Pessoais'
  const generatedAt = new Date().toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  })

  // ── Print Handler ──
  const handlePrint = () => {
    window.print()
  }

  // ── PDF Export Handler (Full WYSIWYG A4 capture of preview) ──
  const handleExportPDF = async () => {
    const sheetEl = reportSheetRef.current
    if (!sheetEl) return

    setExportingPdf(true)
    try {
      const canvas = await html2canvas(sheetEl, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#FFFFFF',
        windowWidth: 1024,
        onclone: (clonedDoc) => {
          const clonedSheet = clonedDoc.querySelector('.report-sheet')
          if (clonedSheet) {
            clonedSheet.style.width = '794px'
            clonedSheet.style.maxWidth = '794px'
            clonedSheet.style.border = 'none'
            clonedSheet.style.borderRadius = '0'
            clonedSheet.style.boxShadow = 'none'
            clonedSheet.style.padding = '28px 32px'
            clonedSheet.style.margin = '0'
            clonedSheet.style.background = '#FFFFFF'
          }
          const clonedTableWrap = clonedDoc.querySelector('.report-table-wrap')
          if (clonedTableWrap) {
            clonedTableWrap.style.overflow = 'visible'
          }
        },
      })

      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const pageW = doc.internal.pageSize.getWidth() // 210mm
      const pageH = doc.internal.pageSize.getHeight() // 297mm
      const marginX = 8
      const marginTop = 8
      const marginBottom = 12

      const contentW = pageW - marginX * 2
      const contentH = pageH - marginTop - marginBottom

      const pxPerMm = canvas.width / contentW
      const pageHeightPx = Math.floor(contentH * pxPerMm)
      const totalPages = Math.max(1, Math.ceil(canvas.height / pageHeightPx))

      for (let page = 0; page < totalPages; page++) {
        if (page > 0) doc.addPage()

        const srcY = page * pageHeightPx
        const sliceH = Math.min(pageHeightPx, canvas.height - srcY)

        const sliceCanvas = document.createElement('canvas')
        sliceCanvas.width = canvas.width
        sliceCanvas.height = sliceH

        const ctx = sliceCanvas.getContext('2d')
        ctx.fillStyle = '#FFFFFF'
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height)
        ctx.drawImage(canvas, 0, srcY, canvas.width, sliceH, 0, 0, canvas.width, sliceH)

        const imgData = sliceCanvas.toDataURL('image/png')
        const imgH = sliceH / pxPerMm
        doc.addImage(imgData, 'PNG', marginX, marginTop, contentW, imgH, undefined, 'FAST')

        doc.setFont('helvetica', 'normal')
        doc.setFontSize(8)
        doc.setTextColor(100, 116, 139)
        doc.text(
          `Página ${page + 1} de ${totalPages}`,
          pageW - marginX,
          pageH - 5,
          { align: 'right' }
        )
      }

      const safeSlug = `${account}_${periodMode === 'month' ? `${selYear}-${String(selMonth + 1).padStart(2, '0')}` : periodMode === 'year' ? selYear : 'periodo'}`
      doc.save(`relatorio_${safeSlug}.pdf`)
    } catch (err) {
      console.error('Erro ao gerar PDF:', err)
      alert('Não foi possível gerar o PDF. Tente novamente.')
    } finally {
      setExportingPdf(false)
    }
  }

  // ── CSV Export Handler ──
  const handleExportCSV = () => {
    const rows = account === 'construcao'
      ? reportData.map(t => ({
          Data: fmtDate(t.dueDate),
          Descrição: t.description,
          Categoria: t.category || 'Outros',
          Quantidade: t.qtd || 1,
          'Valor Unitário': t.valorUnit || t.value,
          'Valor Total': t.value,
        }))
      : reportData.map(t => ({
          Vencimento: fmtDate(t.dueDate),
          Pagamento: t.paymentDate ? fmtDate(t.paymentDate) : '',
          Descrição: t.description,
          Categoria: t.category || 'Outros',
          Tipo: t.type,
          Status: t.effStatus,
          Valor: t.value,
        }))

    const csv = Papa.unparse(rows)
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `relatorio_${account}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="reports-page">
      {/* Page Header (hidden on print) */}
      <div className="reports-page-header no-print">
        <div className="settings-page-title-group">
          <button type="button" className="btn-sm secondary" onClick={onBack}>
            <i className="ti ti-arrow-left" aria-hidden="true" /> Voltar
          </button>
          <div>
            <h1 className="settings-page-title">Relatórios & Exportação</h1>
            <p className="settings-page-subtitle">
              Personalize filtros, visualize a prévia e imprima ou exporte em PDF.
            </p>
          </div>
        </div>

        <div className="reports-action-bar">
          <button
            type="button"
            className="btn-sm secondary"
            onClick={handleExportCSV}
            disabled={loading || reportData.length === 0}
          >
            <i className="ti ti-file-spreadsheet" aria-hidden="true" /> CSV
          </button>
          <button
            type="button"
            className="btn-sm secondary"
            onClick={handlePrint}
            disabled={loading}
          >
            <i className="ti ti-printer" aria-hidden="true" /> Imprimir
          </button>
          <button
            type="button"
            className="btn-save"
            onClick={handleExportPDF}
            disabled={loading || exportingPdf}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}
          >
            <i className={exportingPdf ? 'ti ti-loader' : 'ti ti-file-type-pdf'} aria-hidden="true" />
            {exportingPdf ? 'Gerando PDF...' : 'Exportar PDF'}
          </button>
        </div>
      </div>

      {/* Filters Panel (hidden on print) */}
      <section className="report-filters-card no-print" aria-label="Configuração do relatório">
        <div className="report-filters-grid">
          <div className="form-group">
            <label htmlFor="rep-account">Conta</label>
            <select id="rep-account" value={account} onChange={e => setAccount(e.target.value)}>
              <option value="pessoal">Finanças Pessoais</option>
              <option value="construcao">Construção</option>
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="rep-period">Período</label>
            <select id="rep-period" value={periodMode} onChange={e => setPeriodMode(e.target.value)}>
              <option value="month">Mês específico</option>
              <option value="year">Ano inteiro</option>
              <option value="custom">Intervalo personalizado</option>
              <option value="all">Todo o período</option>
            </select>
          </div>

          {periodMode === 'month' && (
            <>
              <div className="form-group">
                <label htmlFor="rep-month">Mês</label>
                <select id="rep-month" value={selMonth} onChange={e => setSelMonth(Number(e.target.value))}>
                  {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="rep-year">Ano</label>
                <select id="rep-year" value={selYear} onChange={e => setSelYear(Number(e.target.value))}>
                  {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
            </>
          )}

          {periodMode === 'year' && (
            <div className="form-group">
              <label htmlFor="rep-year-only">Ano</label>
              <select id="rep-year-only" value={selYear} onChange={e => setSelYear(Number(e.target.value))}>
                {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          )}

          {periodMode === 'custom' && (
            <>
              <div className="form-group">
                <label htmlFor="rep-start">Data inicial</label>
                <input id="rep-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
              </div>
              <div className="form-group">
                <label htmlFor="rep-end">Data final</label>
                <input id="rep-end" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} />
              </div>
            </>
          )}

          {account === 'pessoal' && (
            <>
              <div className="form-group">
                <label htmlFor="rep-type">Tipo</label>
                <select id="rep-type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
                  <option value="all">Todos</option>
                  <option value="receita">Somente Receitas</option>
                  <option value="despesa">Somente Despesas</option>
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="rep-status">Status</label>
                <select id="rep-status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                  <option value="all">Todos</option>
                  <option value="pago">Pagos</option>
                  <option value="pendente">Pendentes</option>
                  <option value="atrasado">Atrasados</option>
                </select>
              </div>
            </>
          )}

          <div className="form-group">
            <label htmlFor="rep-cat">Categoria</label>
            <select id="rep-cat" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
              <option value="all">Todas as categorias</option>
              {availableCategories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>

        <div className="report-sections-toggles">
          <span className="report-toggles-label">Incluir no relatório:</span>
          <label className="report-check">
            <input type="checkbox" checked={includeSummary} onChange={e => setIncludeSummary(e.target.checked)} />
            Resumo financeiro
          </label>
          <label className="report-check">
            <input type="checkbox" checked={includeCategories} onChange={e => setIncludeCategories(e.target.checked)} />
            Distribuição por categoria
          </label>
          <label className="report-check">
            <input type="checkbox" checked={includeTable} onChange={e => setIncludeTable(e.target.checked)} />
            Tabela detalhada
          </label>
        </div>
      </section>

      {/* Printable A4 Document Sheet Preview */}
      <div className="report-a4-stage">
        <div className="report-a4-caption no-print">
          <i className="ti ti-file-description" aria-hidden="true" />
          Prévia do documento — Formato A4 (somente esta folha será impressa ou exportada)
        </div>

        <article ref={reportSheetRef} className="report-sheet" aria-label="Prévia do relatório A4">
          <div className="report-sheet-header">
            <div className="report-sheet-brand">
              <span className="report-sheet-badge">
                <i className={account === 'construcao' ? 'ti ti-hammer' : 'ti ti-wallet'} aria-hidden="true" />
              </span>
              <div>
                <h2 className="report-sheet-title">Relatório — {accountTitle}</h2>
                <p className="report-sheet-period">Período: {periodLabel}</p>
              </div>
            </div>

            <div className="report-sheet-meta">
              <span>Emitido em: <strong>{generatedAt}</strong></span>
              <span>Responsável: <strong>{activeUser?.username || 'Administrador'}</strong></span>
              <span>Registros: <strong>{reportData.length}</strong></span>
            </div>
          </div>

          {((account === 'pessoal' && (typeFilter !== 'all' || statusFilter !== 'all')) || categoryFilter !== 'all') && (
            <div className="report-active-filters">
              Filtros aplicados:{' '}
              {[
                account === 'pessoal' && typeFilter !== 'all' ? `Tipo: ${typeFilter}` : null,
                account === 'pessoal' && statusFilter !== 'all' ? `Status: ${statusFilter}` : null,
                categoryFilter !== 'all' ? `Categoria: ${categoryFilter}` : null,
              ].filter(Boolean).join(' • ')}
            </div>
          )}

          {loading ? (
            <div className="report-empty">
              <i className="ti ti-loader loading-spinner" aria-hidden="true" />
              <div>Carregando dados do relatório...</div>
            </div>
          ) : (
            <>
              {/* Summary KPIs */}
              {includeSummary && (
                <div className={`report-kpi-grid${account === 'construcao' ? ' cols-3' : ''}`}>
                  {account === 'construcao' ? (
                    <>
                      <div className="report-kpi kpi-red">
                        <span className="report-kpi-label">Total de Despesas</span>
                        <span className="report-kpi-val red">R$ {fmtMoney(metrics.totalDespesas)}</span>
                      </div>
                      <div className="report-kpi kpi-blue">
                        <span className="report-kpi-label">Lançamentos</span>
                        <span className="report-kpi-val blue">{metrics.qtdDespesas}</span>
                      </div>
                      <div className="report-kpi kpi-green">
                        <span className="report-kpi-label">Ticket Médio</span>
                        <span className="report-kpi-val green">R$ {fmtMoney(metrics.ticketMedio)}</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="report-kpi kpi-green">
                        <span className="report-kpi-label">Receitas ({metrics.qtdReceitas})</span>
                        <span className="report-kpi-val green">R$ {fmtMoney(metrics.totalReceitas)}</span>
                      </div>
                      <div className="report-kpi kpi-red">
                        <span className="report-kpi-label">Despesas ({metrics.qtdDespesas})</span>
                        <span className="report-kpi-val red">R$ {fmtMoney(metrics.totalDespesas)}</span>
                      </div>
                      <div className={`report-kpi ${metrics.saldo >= 0 ? 'kpi-blue' : 'kpi-red'}`}>
                        <span className="report-kpi-label">Saldo do Período</span>
                        <span className={`report-kpi-val ${metrics.saldo >= 0 ? 'blue' : 'red'}`}>
                          {metrics.saldo < 0 ? '− ' : ''}R$ {fmtMoney(Math.abs(metrics.saldo))}
                        </span>
                      </div>
                      <div className="report-kpi kpi-amber">
                        <span className="report-kpi-label">Pendentes ({metrics.qtdPendentes})</span>
                        <span className="report-kpi-val amber">R$ {fmtMoney(metrics.totalPendente)}</span>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Category Breakdown */}
              {includeCategories && categoryBreakdown.rows.length > 0 && (
                <div className="report-block">
                  <h3 className="report-block-title">
                    {categoryBreakdown.targetType === 'receita'
                      ? 'Receitas por Categoria'
                      : 'Despesas por Categoria'}
                  </h3>
                  <div className="report-cat-list">
                    {categoryBreakdown.rows.map(r => (
                      <div className="report-cat-row" key={r.name}>
                        <div className="report-cat-name">
                          <span className="cat-dot" style={{ background: r.color }} />
                          <span>{r.name}</span>
                          <span className="report-cat-count">({r.count})</span>
                        </div>
                        <div className="bar-track">
                          <div className="bar-fill" style={{ width: `${Math.round(r.pct)}%`, background: r.color }} />
                        </div>
                        <div className="report-cat-pct">{r.pct.toFixed(1)}%</div>
                        <div className="report-cat-val">R$ {fmtMoney(r.value)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Detailed Table */}
              {includeTable && (
                <div className="report-block">
                  <h3 className="report-block-title">
                    Lançamentos Detalhados ({reportData.length})
                  </h3>

                  {reportData.length === 0 ? (
                    <div className="report-empty">
                      Nenhum lançamento encontrado para os filtros selecionados.
                    </div>
                  ) : (
                    <div className="report-table-wrap">
                      <table className="report-table">
                        <thead>
                          {account === 'construcao' ? (
                            <tr>
                              <th>Data</th>
                              <th>Descrição</th>
                              <th>Categoria</th>
                              <th className="num">Qtd.</th>
                              <th className="num">Unitário</th>
                              <th className="num">Total</th>
                            </tr>
                          ) : (
                            <tr>
                              <th>Vencimento</th>
                              <th>Descrição</th>
                              <th>Categoria</th>
                              <th>Status</th>
                              <th className="num">Valor</th>
                            </tr>
                          )}
                        </thead>
                        <tbody>
                          {reportData.map(t => (
                            <tr key={t.id}>
                              <td className="num-text">{fmtDate(t.dueDate)}</td>
                              <td className="desc-col">
                                {t.description}
                                {t.installmentNum && (
                                  <span className="report-inst"> ({t.installmentNum}/{t.installmentTotal})</span>
                                )}
                              </td>
                              <td>{t.category || 'Outros'}</td>
                              {account === 'construcao' ? (
                                <>
                                  <td className="num">{fmtQtd(t.qtd || 1)}</td>
                                  <td className="num">R$ {fmtMoney(t.valorUnit || t.value)}</td>
                                  <td className="num val-expense">R$ {fmtMoney(t.value)}</td>
                                </>
                              ) : (
                                <>
                                  <td>
                                    <span className={`report-status-pill ${t.effStatus}`}>
                                      {t.effStatus.charAt(0).toUpperCase() + t.effStatus.slice(1)}
                                    </span>
                                  </td>
                                  <td className={`num ${t.type === 'receita' ? 'val-income' : 'val-expense'}`}>
                                    {t.type === 'receita' ? '+' : '−'} R$ {fmtMoney(t.value)}
                                  </td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          {account === 'construcao' ? (
                            <tr>
                              <td colSpan={5} className="foot-label">Total Geral</td>
                              <td className="num val-expense">R$ {fmtMoney(metrics.totalDespesas)}</td>
                            </tr>
                          ) : (
                            <tr>
                              <td colSpan={4} className="foot-label">Saldo do Período</td>
                              <td className={`num ${metrics.saldo >= 0 ? 'val-income' : 'val-expense'}`}>
                                {metrics.saldo < 0 ? '− ' : ''}R$ {fmtMoney(Math.abs(metrics.saldo))}
                              </td>
                            </tr>
                          )}
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              )}

              <div className="report-sheet-footer">
                <span>Finanças — Relatório {accountTitle}</span>
                <span>Período: {periodLabel} • Emitido em {generatedAt}</span>
              </div>
            </>
          )}
        </article>
      </div>
    </div>
  )
}
