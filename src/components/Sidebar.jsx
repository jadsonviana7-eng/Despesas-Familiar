import { useEffect } from 'react'

export default function Sidebar({
  currentAccount,
  activeView,
  activeUser,
  theme,
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
  onSelectAccount,
  onOpenBanks,
  onOpenReceipts,
  onOpenImportReceipt,
  onOpenReports,
  onOpenSettings,
  onNewTransaction,
  onToggleTheme,
  onLogout,
}) {
  // Close mobile drawer on Escape key & lock body scroll when open
  useEffect(() => {
    if (!mobileOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onCloseMobile()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [mobileOpen, onCloseMobile])

  const handleNavClick = (action) => {
    action()
    onCloseMobile()
  }

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        id="app-sidebar"
        className={`sidebar${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}
        aria-label="Menu lateral"
      >
        {/* Brand Header */}
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <span className="logo-mark">
              <i className="ti ti-wallet" aria-hidden="true" />
            </span>
            <div className="sidebar-brand-text">
              <span className="sidebar-brand-name">Finanças</span>
              <span className="sidebar-brand-sub">Gestão Inteligente</span>
            </div>
          </div>

          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expandir menu' : 'Recolher menu'}
          >
            <i
              className={collapsed ? 'ti ti-layout-sidebar-left-expand' : 'ti ti-layout-sidebar-left-collapse'}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            className="sidebar-mobile-close"
            onClick={onCloseMobile}
            aria-label="Fechar menu"
          >
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>

        {/* Primary Action */}
        <div className="sidebar-cta-wrap">
          <button
            type="button"
            className="sidebar-cta-btn"
            onClick={() => handleNavClick(onNewTransaction)}
            title="Novo lançamento"
          >
            <i className="ti ti-plus" aria-hidden="true" />
            <span className="sidebar-item-label">Novo lançamento</span>
          </button>
          <button
            type="button"
            className="sidebar-cta-secondary-btn"
            onClick={() => handleNavClick(onOpenImportReceipt)}
            title="Ler Cupom Fiscal (QR / Foto)"
          >
            <i className="ti ti-qrcode" aria-hidden="true" />
            <span className="sidebar-item-label">Ler Cupom Fiscal</span>
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="sidebar-nav" aria-label="Navegação principal">
          <div className="sidebar-group">
            <span className="sidebar-group-label">Contas</span>

            <button
              type="button"
              className={`sidebar-nav-item${activeView === 'dashboard' && currentAccount === 'pessoal' ? ' active' : ''}`}
              aria-current={activeView === 'dashboard' && currentAccount === 'pessoal' ? 'page' : undefined}
              onClick={() => handleNavClick(() => onSelectAccount('pessoal'))}
              title="Finanças Pessoais"
            >
              <span className="sidebar-nav-icon">
                <i className="ti ti-wallet" aria-hidden="true" />
              </span>
              <span className="sidebar-item-label">Finanças Pessoais</span>
            </button>

            <button
              type="button"
              className={`sidebar-nav-item${activeView === 'dashboard' && currentAccount === 'construcao' ? ' active' : ''}`}
              aria-current={activeView === 'dashboard' && currentAccount === 'construcao' ? 'page' : undefined}
              onClick={() => handleNavClick(() => onSelectAccount('construcao'))}
              title="Construção"
            >
              <span className="sidebar-nav-icon">
                <i className="ti ti-hammer" aria-hidden="true" />
              </span>
              <span className="sidebar-item-label">Construção</span>
            </button>

            <button
              type="button"
              className={`sidebar-nav-item${activeView === 'banks' ? ' active' : ''}`}
              aria-current={activeView === 'banks' ? 'page' : undefined}
              onClick={() => handleNavClick(onOpenBanks)}
              title="Bancos & Faturas (Open Finance)"
            >
              <span className="sidebar-nav-icon">
                <i className="ti ti-building-bank" aria-hidden="true" />
              </span>
              <span className="sidebar-item-label">Bancos & Faturas</span>
            </button>
          </div>

          <div className="sidebar-group">
            <span className="sidebar-group-label">Análise & Sistema</span>

            <button
              type="button"
              className={`sidebar-nav-item${activeView === 'receipts' ? ' active' : ''}`}
              aria-current={activeView === 'receipts' ? 'page' : undefined}
              onClick={() => handleNavClick(onOpenReceipts)}
              title="Cupons & Comparador"
            >
              <span className="sidebar-nav-icon">
                <i className="ti ti-receipt-2" aria-hidden="true" />
              </span>
              <span className="sidebar-item-label">Cupons & Comparador</span>
            </button>

            <button
              type="button"
              className={`sidebar-nav-item${activeView === 'reports' ? ' active' : ''}`}
              aria-current={activeView === 'reports' ? 'page' : undefined}
              onClick={() => handleNavClick(onOpenReports)}
              title="Relatórios"
            >
              <span className="sidebar-nav-icon">
                <i className="ti ti-file-analytics" aria-hidden="true" />
              </span>
              <span className="sidebar-item-label">Relatórios</span>
            </button>

            <button
              type="button"
              className={`sidebar-nav-item${activeView === 'settings' ? ' active' : ''}`}
              aria-current={activeView === 'settings' ? 'page' : undefined}
              onClick={() => handleNavClick(onOpenSettings)}
              title="Configurações"
            >
              <span className="sidebar-nav-icon">
                <i className="ti ti-settings" aria-hidden="true" />
              </span>
              <span className="sidebar-item-label">Configurações</span>
            </button>
          </div>
        </nav>

        {/* Footer: Theme & User */}
        <div className="sidebar-footer">
          <button
            type="button"
            className="sidebar-theme-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
            title={theme === 'dark' ? 'Modo claro' : 'Modo escuro'}
          >
            <span className="sidebar-nav-icon">
              <i className={theme === 'dark' ? 'ti ti-sun' : 'ti ti-moon'} aria-hidden="true" />
            </span>
            <span className="sidebar-item-label">
              {theme === 'dark' ? 'Modo Claro' : 'Modo Escuro'}
            </span>
            <span className={`sidebar-theme-pill${theme === 'dark' ? ' dark' : ''}`} aria-hidden="true">
              <span className="sidebar-theme-knob" />
            </span>
          </button>

          <div className="sidebar-user-card">
            {activeUser.photo ? (
              <img src={activeUser.photo} alt={activeUser.username} className="sidebar-user-avatar" />
            ) : (
              <div className="sidebar-user-avatar-placeholder">
                {activeUser.username ? activeUser.username.charAt(0) : 'U'}
              </div>
            )}

            <div className="sidebar-user-meta">
              <span className="sidebar-user-name">{activeUser.username}</span>
              <span className="sidebar-user-role">{activeUser.profile}</span>
            </div>

            <button
              type="button"
              className="sidebar-logout-btn"
              onClick={() => handleNavClick(onLogout)}
              aria-label="Sair da conta"
              title="Sair"
            >
              <i className="ti ti-logout" aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}
