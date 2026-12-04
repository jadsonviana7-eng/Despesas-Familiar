const fmt = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fmtSigned = (v) => `${v < 0 ? '− ' : '+ '}R$ ${fmt(Math.abs(v))}`

export default function Summary({
  transactions,
  filteredTransactions,
  currentAccount,
  totalConstruction,
  activeFilter,
  previousBalance = 0,
  showAll = false,
}) {
  const receitas = transactions.filter(t => t.type === 'receita')
  const despesas = transactions.filter(t => t.type === 'despesa')

  const totalReceitas = receitas.reduce((s, t) => s + (t.value || 0), 0)
  const totalDespesas = despesas.reduce((s, t) => s + (t.value || 0), 0)
  const saldoMes = totalReceitas - totalDespesas
  const saldoAnterior = showAll ? 0 : (Number(previousBalance) || 0)
  const saldoAcumulado = Math.round((saldoAnterior + saldoMes) * 100) / 100

  const pendentes = transactions.filter(t =>
    (t.computedStatus || t.status) !== 'pago' && t.type === 'despesa'
  )
  const totalPendente = pendentes.reduce((s, t) => s + (t.value || 0), 0)

  const atrasados = transactions.filter(t => (t.computedStatus || t.status) === 'atrasado')
  const pagas = transactions.filter(t => t.status === 'pago')

  if (currentAccount === 'construcao') {
    const isFiltered = activeFilter && activeFilter !== 'all'
    const dispTransactions = isFiltered ? filteredTransactions : transactions
    const dispDespesas = dispTransactions.filter(t => t.type === 'despesa')
    const dispTotal = dispDespesas.reduce((s, t) => s + (t.value || 0), 0)

    return (
      <div className="summary-grid construcao-grid">
        <div className="sum-card accent-blue">
          <div className="sum-card-head">
            <span className="sum-label">
              {isFiltered ? `Total: ${activeFilter}` : 'Valor por período selecionado'}
            </span>
            <span className="sum-icon-badge blue">
              <i className="ti ti-calendar-event" aria-hidden="true" />
            </span>
          </div>
          <div className="sum-val red">R$ {fmt(dispTotal)}</div>
          <div className="sum-sub">{dispDespesas.length} lançamento{dispDespesas.length !== 1 ? 's' : ''}</div>
        </div>

        <div className="sum-card accent-red">
          <div className="sum-card-head">
            <span className="sum-label">
              {isFiltered ? `Soma Global: ${activeFilter}` : 'Valor de despesas total'}
            </span>
            <span className="sum-icon-badge red">
              <i className="ti ti-hammer" aria-hidden="true" />
            </span>
          </div>
          <div className="sum-val red">R$ {fmt(totalConstruction || 0)}</div>
          <div className="sum-sub">{isFiltered ? `Gasto total com ${activeFilter}` : 'Soma global da obra'}</div>
        </div>
      </div>
    )
  }

  return (
    <div className="summary-grid">
      <div className="sum-card accent-green">
        <div className="sum-card-head">
          <span className="sum-label">Receitas</span>
          <span className="sum-icon-badge green">
            <i className="ti ti-trending-up" aria-hidden="true" />
          </span>
        </div>
        <div className="sum-val green">R$ {fmt(totalReceitas)}</div>
        <div className="sum-sub">{receitas.length} lançamento{receitas.length !== 1 ? 's' : ''}</div>
      </div>

      <div className="sum-card accent-red">
        <div className="sum-card-head">
          <span className="sum-label">Despesas</span>
          <span className="sum-icon-badge red">
            <i className="ti ti-trending-down" aria-hidden="true" />
          </span>
        </div>
        <div className="sum-val red">R$ {fmt(totalDespesas)}</div>
        <div className="sum-sub">{despesas.length} lançamento{despesas.length !== 1 ? 's' : ''}</div>
      </div>

      <div className={`sum-card ${saldoAcumulado >= 0 ? 'accent-blue' : 'accent-red'}`}>
        <div className="sum-card-head">
          <span className="sum-label">{showAll ? 'Saldo Geral' : 'Saldo Acumulado'}</span>
          <span className={`sum-icon-badge ${saldoAcumulado >= 0 ? 'blue' : 'red'}`}>
            <i className="ti ti-scale" aria-hidden="true" />
          </span>
        </div>
        <div className={`sum-val ${saldoAcumulado >= 0 ? 'blue' : 'red'}`}>
          {saldoAcumulado < 0 ? '− ' : ''}R$ {fmt(Math.abs(saldoAcumulado))}
        </div>
        {!showAll ? (
          <div className="sum-balance-breakdown">
            <span className={saldoAnterior >= 0 ? 'pos' : 'neg'}>
              Anterior: {fmtSigned(saldoAnterior)}
            </span>
            <span className={saldoMes >= 0 ? 'pos' : 'neg'}>
              Mês: {fmtSigned(saldoMes)}
            </span>
          </div>
        ) : (
          <div className="sum-sub">
            {pagas.length} pago{pagas.length !== 1 ? 's' : ''} · {atrasados.length} atrasado{atrasados.length !== 1 ? 's' : ''}
          </div>
        )}
      </div>

      <div className="sum-card accent-amber">
        <div className="sum-card-head">
          <span className="sum-label">Pendentes</span>
          <span className="sum-icon-badge amber">
            <i className="ti ti-clock" aria-hidden="true" />
          </span>
        </div>
        <div className="sum-val amber">R$ {fmt(totalPendente)}</div>
        <div className="sum-sub">
          {pendentes.length} conta{pendentes.length !== 1 ? 's' : ''} a pagar
          {atrasados.length > 0 ? ` · ${atrasados.length} atrasada${atrasados.length !== 1 ? 's' : ''}` : ''}
        </div>
      </div>
    </div>
  )
}
