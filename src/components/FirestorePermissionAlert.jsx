import { useState } from 'react'

export default function FirestorePermissionAlert({ onClose }) {
  const [copied, setCopied] = useState(false)

  const rulesCode = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /transactions/{id} { allow read, create, update, delete: if true; }
    match /categories/{id}   { allow read, create, update, delete: if true; }
    match /users/{id}        { allow read, create, update, delete: if true; }
    match /{document=**}     { allow read, write: if false; }
  }
}`

  const handleCopy = () => {
    navigator.clipboard.writeText(rulesCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="firestore-permission-alert">
      <div className="fpa-header">
        <div className="fpa-title">
          <i className="ti ti-shield-x" aria-hidden="true" />
          <span>Erro de Permissão no Firebase Firestore (permission-denied)</span>
        </div>
        {onClose && (
          <button onClick={onClose} className="fpa-close" title="Fechar aviso" aria-label="Fechar aviso">
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        )}
      </div>

      <p className="fpa-desc">
        O banco de dados Firestore recusou o acesso porque as <strong>Regras de Segurança</strong> do projeto no Firebase Console estão bloqueando a leitura/escrita (regras expiradas ou restritas).
      </p>

      <div className="fpa-guide">
        <strong className="fpa-guide-title">Como resolver no Firebase Console:</strong>
        <ol>
          <li>Acesse o <a href="https://console.firebase.google.com" target="_blank" rel="noreferrer">Firebase Console</a></li>
          <li>Selecione o projeto <strong>despesas-familiar-584c3</strong></li>
          <li>Vá no menu lateral em <strong>Firestore Database</strong> → aba <strong>Regras (Rules)</strong></li>
          <li>Substitua as regras atuais pelo código abaixo e clique em <strong>Publicar (Publish)</strong>:</li>
        </ol>

        <div className="fpa-code-wrap">
          <pre className="fpa-code">{rulesCode}</pre>
          <button
            type="button"
            onClick={handleCopy}
            className={`fpa-copy-btn${copied ? ' copied' : ''}`}
          >
            {copied ? '✓ Copiado!' : 'Copiar Regras'}
          </button>
        </div>
      </div>
    </div>
  )
}
