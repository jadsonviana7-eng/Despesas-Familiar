// Parser inteligente para QR Codes e Códigos de Contas Brasileiras:
// - PIX EMVCo (BR Code) presente em contas de energia, água, internet e boletos híbridos
// - Contas de Consumo / Concessionárias (FEBRABAN Arrecadação: 44 ou 48 dígitos iniciando com 8)
// - Boletos Bancários (44 dígitos código de barras ou 47 dígitos linha digitável)

const CONCESSIONARIAS_CNPJ = {
  '12272084000100': 'Equatorial Alagoas',
  '06272793000184': 'Equatorial Maranhão',
  '04895728000180': 'Equatorial Pará',
  '06840748000189': 'Equatorial Piauí',
  '01543032000104': 'Equatorial Goiás',
  '08467115000100': 'Equatorial Energia',
  '10835932000108': 'Neoenergia Pernambuco (Celpe)',
  '15139629000194': 'Neoenergia Coelba',
  '08324196000181': 'Neoenergia Cosern',
  '02328280000197': 'Neoenergia Elektro',
  '07047251000170': 'Enel Ceará',
  '61695227000193': 'Enel São Paulo',
  '33050071000158': 'Enel Rio',
  '06981180000116': 'Cemig',
  '33050196000188': 'CPFL Paulista',
  '04368898000106': 'Copel',
  '08336783000190': 'Celesc',
  '60444437000146': 'Light',
  '09095183000140': 'Energisa Paraíba',
  '13017462000163': 'Energisa Sergipe',
  '07716111000165': 'Compesa',
  '43776517000180': 'Sabesp',
  '76484013000145': 'Sanepar',
  '33352394000104': 'Cedae',
  '13504675000110': 'Embasa',
}

const BANCOS = {
  '001': 'Banco do Brasil',
  '033': 'Santander',
  '077': 'Banco Inter',
  '104': 'Caixa Econômica',
  '208': 'BTG Pactual',
  '212': 'Banco Original',
  '237': 'Bradesco',
  '260': 'Nubank',
  '290': 'PagBank',
  '323': 'Mercado Pago',
  '336': 'C6 Bank',
  '341': 'Itaú',
  '380': 'PicPay',
  '403': 'Cora',
  '422': 'Safra',
  '655': 'Neon / Votorantim',
  '748': 'Sicredi',
  '756': 'Sicoob',
}

const SEGMENTOS_CONCESSIONARIA = {
  '1': { label: 'Imposto / Prefeitura', categoryHint: 'moradia' },
  '2': { label: 'Conta de Água / Saneamento', categoryHint: 'moradia' },
  '3': { label: 'Conta de Energia / Gás', categoryHint: 'moradia' },
  '4': { label: 'Conta de Internet / Telefonia', categoryHint: 'moradia' },
  '5': { label: 'Órgão Governamental', categoryHint: 'outros' },
  '6': { label: 'Carnê / Fatura', categoryHint: 'outros' },
  '7': { label: 'Multa de Trânsito', categoryHint: 'transporte' },
  '9': { label: 'Fatura / Concessionária', categoryHint: 'moradia' },
}

/**
 * Decodifica campos TLV (Tag-Length-Value) do padrão EMVCo / PIX BR Code
 */
function parseEMVTLV(payload) {
  const result = {}
  let i = 0
  while (i + 4 <= payload.length) {
    const tag = payload.slice(i, i + 2)
    const len = parseInt(payload.slice(i + 2, i + 4), 10)
    if (isNaN(len) || len < 0 || i + 4 + len > payload.length) break
    const value = payload.slice(i + 4, i + 4 + len)
    result[tag] = value
    i += 4 + len
  }
  return result
}

/**
 * Classifica o tipo de conta e sugere descrição amigável + categoria a partir do beneficiário/URL
 */
function classificarBeneficiario(nome = '', urlOuChave = '') {
  const texto = `${nome} ${urlOuChave}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  const nomeLimpo = String(nome || '').trim()

  if (
    /neoenergia|celpe|coelba|cosern|elektro|enel|cemig|cpfl|copel|equatorial|energisa|light|celesc|ceee|edp|roraima energia|amazonas energia|energia/.test(texto)
  ) {
    return {
      description: nomeLimpo ? `Conta de Energia — ${nomeLimpo}` : 'Conta de Energia Elétrica',
      categoryHint: 'moradia',
      billKind: 'Energia'
    }
  }

  if (
    /compesa|sabesp|sanepar|cedae|embasa|cagece|copasa|casan|corsan|saneago|caesb|caern|deso|cagepa|cosanpa|caema|igua|brk|aegea|aguas|saneamento|agua/.test(texto)
  ) {
    return {
      description: nomeLimpo ? `Conta de Água — ${nomeLimpo}` : 'Conta de Água',
      categoryHint: 'moradia',
      billKind: 'Água'
    }
  }

  if (
    /vivo|telefonica|claro|net servicos|tim |tim s\.a|oi s\.a|oi movel|brisanet|algar|sky |starlink|desktop|vero|unifique|mob telecom|giga\+|fibra|internet|telecom|banda larga/.test(texto)
  ) {
    return {
      description: nomeLimpo ? `Internet / Telefonia — ${nomeLimpo}` : 'Conta de Internet',
      categoryHint: 'moradia',
      billKind: 'Internet / Telefone'
    }
  }

  if (/copergas|comgas|naturgy|ceg |ultragaz|supergasbras|liquigas|gas/.test(texto)) {
    return {
      description: nomeLimpo ? `Conta de Gás — ${nomeLimpo}` : 'Conta de Gás',
      categoryHint: 'moradia',
      billKind: 'Gás'
    }
  }

  if (/condomin|aluguel|imobiliaria|quintoandar|iptu/.test(texto)) {
    return {
      description: nomeLimpo ? `Moradia — ${nomeLimpo}` : 'Condomínio / Aluguel',
      categoryHint: 'moradia',
      billKind: 'Moradia'
    }
  }

  if (/unimed|hapvida|bradesco saude|sulamerica|amil|notredame|intermedica|drogaria|farmacia|hospital|clinica|lab/.test(texto)) {
    return {
      description: nomeLimpo ? `Saúde — ${nomeLimpo}` : 'Despesa de Saúde',
      categoryHint: 'saude',
      billKind: 'Saúde'
    }
  }

  if (/escola|colegio|faculdade|universidade|curso|educacao|estacio|anhanguera|unip|senac|senai/.test(texto)) {
    return {
      description: nomeLimpo ? `Educação — ${nomeLimpo}` : 'Mensalidade Escolar',
      categoryHint: 'educacao',
      billKind: 'Educação'
    }
  }

  return {
    description: nomeLimpo || 'Pagamento via PIX',
    categoryHint: 'outros',
    billKind: 'PIX'
  }
}

/**
 * Converte fator de vencimento FEBRABAN (4 dígitos) em YYYY-MM-DD
 * Considera a virada oficial de 22/02/2025 (fator reiniciado em 1000 = 2025-02-22)
 */
function fatorVencimentoParaData(fatorNum) {
  if (!fatorNum || fatorNum <= 0) return ''

  // Regra FEBRABAN pós-22/02/2025: fator 1000 = 2025-02-22
  const base2025 = new Date(Date.UTC(2025, 1, 22))
  const dataNova = new Date(base2025.getTime() + (fatorNum - 1000) * 86400000)

  // Se o fator for muito alto (ex: > 9000, boletos antigos pré-2025), usa base 1997-10-07
  if (fatorNum >= 9000) {
    const base1997 = new Date(Date.UTC(1997, 9, 7))
    const dataAntiga = new Date(base1997.getTime() + fatorNum * 86400000)
    return dataAntiga.toISOString().slice(0, 10)
  }

  if (fatorNum >= 1000) {
    return dataNova.toISOString().slice(0, 10)
  }

  return ''
}

/**
 * Parser principal para qualquer QR Code ou código colado de conta/boleto/PIX
 */
export function parseBillOrPixCode(rawInput) {
  const text = String(rawInput || '').trim()
  if (!text) return null

  // 1. PIX EMVCo (BR Code) — inicia com 000201
  if (text.startsWith('000201')) {
    const tlv = parseEMVTLV(text)
    const merchantInfo = tlv['26'] ? parseEMVTLV(tlv['26']) : {}
    const additional = tlv['62'] ? parseEMVTLV(tlv['62']) : {}

    const pixKeyOrUrl = merchantInfo['01'] || merchantInfo['25'] || ''
    const merchantName = (tlv['59'] || '').trim()
    const merchantCity = (tlv['60'] || '').trim()
    const rawAmount = tlv['54'] ? parseFloat(tlv['54'].replace(',', '.')) : 0
    const value = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount * 100) / 100 : 0
    const txid = additional['05'] || ''

    const info = classificarBeneficiario(merchantName, pixKeyOrUrl)

    return {
      format: 'pix',
      badge: `PIX • ${info.billKind}`,
      description: info.description,
      value,
      dueDate: '',
      categoryHint: info.categoryHint,
      meta: [
        merchantName && merchantName !== info.description ? merchantName : null,
        merchantCity || null,
        txid && txid !== '***' ? `Ref: ${txid.slice(0, 20)}` : null,
      ].filter(Boolean).join(' • ')
    }
  }

  // 2. QR Code ou Chave de NF3-e (Energia Elétrica - modelo 66) ou NFCom (Internet/Telecom - modelo 62)
  const chave44Match = text.replace(/[\s.\-]/g, '').match(/(\d{44})/)
  const isNf3eUrl = /nf3e|nfcom|svrs\.rs\.gov\.br/i.test(text)
  if (isNf3eUrl || (chave44Match && ['66', '62'].includes(chave44Match[1].slice(20, 22)))) {
    const chave = chave44Match ? chave44Match[1] : ''
    const modelo = chave.length === 44 ? chave.slice(20, 22) : ''

    if (modelo === '66' || /nf3e/i.test(text)) {
      const ano = chave ? `20${chave.slice(2, 4)}` : ''
      const mes = chave ? chave.slice(4, 6) : ''
      const cnpj = chave ? chave.slice(6, 20) : ''
      const refStr = mes && ano ? `${mes}/${ano}` : ''
      const nomeConcessionaria = CONCESSIONARIAS_CNPJ[cnpj] || 'Energia Elétrica'
      const emContingencia = chave.length === 44 && chave[34] === '2'

      return {
        format: 'nf3e',
        url: text.startsWith('http') ? text : '',
        chave,
        emContingencia,
        badge: 'NF3-e • Energia Elétrica',
        description: `Conta de Energia — ${nomeConcessionaria}${refStr ? ` (${refStr})` : ''}`,
        value: 0,
        dueDate: '',
        categoryHint: 'moradia',
        meta: emContingencia
          ? `${nomeConcessionaria}${refStr ? ` • Ref. ${refStr}` : ''} • Nota em contingência (use "Foto (IA)" ou informe valor e vencimento abaixo)`
          : `${nomeConcessionaria}${refStr ? ` • Ref. ${refStr}` : ''} • Consultando valor na SEFAZ...`
      }
    }

    if (modelo === '62' || /nfcom/i.test(text)) {
      const ano = chave ? `20${chave.slice(2, 4)}` : ''
      const mes = chave ? chave.slice(4, 6) : ''
      const refStr = mes && ano ? `${mes}/${ano}` : ''
      return {
        format: 'nfcom',
        url: text.startsWith('http') ? text : '',
        chave,
        badge: 'NFCom • Internet / Telecom',
        description: `Conta de Internet / Telefonia${refStr ? ` (${refStr})` : ''}`,
        value: 0,
        dueDate: '',
        categoryHint: 'moradia',
        meta: refStr ? `Referência ${refStr}` : 'Nota Fiscal de Comunicação identificada'
      }
    }
  }

  // 3. URL de Nota Fiscal de Consumidor (NFC-e / SEFAZ)
  if (/sefaz|fazenda|nfce|nfe/i.test(text) && text.startsWith('http')) {
    return {
      format: 'nfce',
      badge: 'QR Code NFC-e',
      description: 'Compra via Cupom Fiscal',
      value: 0,
      dueDate: '',
      categoryHint: 'alimentacao',
      meta: 'Este é um QR Code de Cupom Fiscal. Para importar item por item, use "Ler Cupom Fiscal" no menu lateral.'
    }
  }

  // 4. Somente dígitos (Boleto Bancário ou Conta de Concessionária) — nunca URLs
  if (text.startsWith('http://') || text.startsWith('https://')) {
    return null
  }
  const digits = text.replace(/\D/g, '')

  // 4A. Conta de Concessionária / Arrecadação (44 ou 48 dígitos começando com 8)
  if ((digits.length === 44 || digits.length === 48) && digits.startsWith('8')) {
    let barcode44 = digits
    if (digits.length === 48) {
      // Remove os 4 dígitos verificadores de cada bloco de 12 (posições 11, 23, 35, 47)
      barcode44 =
        digits.slice(0, 11) +
        digits.slice(12, 23) +
        digits.slice(24, 35) +
        digits.slice(36, 47)
    }

    const segCode = barcode44[1]
    const idValor = barcode44[2]
    const segInfo = SEGMENTOS_CONCESSIONARIA[segCode] || { label: 'Conta de Consumo', categoryHint: 'moradia' }

    // Dígito 3 = '6' ou '8' indica valor efetivo em reais (posições 4..14 = 11 dígitos em centavos)
    let value = 0
    if (idValor === '6' || idValor === '8') {
      const centavos = parseInt(barcode44.slice(4, 15), 10)
      if (!isNaN(centavos) && centavos > 0) {
        value = Math.round(centavos) / 100
      }
    }

    return {
      format: 'concessionaria',
      badge: 'Conta de Consumo',
      description: segInfo.label,
      value,
      dueDate: '',
      categoryHint: segInfo.categoryHint,
      meta: value > 0
        ? `Código de arrecadação lido (segmento ${segCode})`
        : 'Código lido (valor não embutido neste código — confirme abaixo)'
    }
  }

  // 4B. Boleto Bancário (Linha digitável 47 dígitos)
  if (digits.length === 47) {
    const bankCode = digits.slice(0, 3)
    const bankName = BANCOS[bankCode] || `Banco ${bankCode}`
    const fator = parseInt(digits.slice(33, 37), 10)
    const centavos = parseInt(digits.slice(37, 47), 10)
    const value = !isNaN(centavos) && centavos > 0 ? Math.round(centavos) / 100 : 0
    const dueDate = fatorVencimentoParaData(fator)

    return {
      format: 'boleto',
      badge: 'Boleto Bancário',
      description: `Boleto — ${bankName}`,
      value,
      dueDate,
      categoryHint: 'outros',
      meta: [
        bankName,
        dueDate ? `Venc. ${dueDate.split('-').reverse().join('/')}` : null,
      ].filter(Boolean).join(' • ')
    }
  }

  // 4C. Boleto Bancário (Código de barras 44 dígitos)
  if (digits.length === 44 && !digits.startsWith('8')) {
    const bankCode = digits.slice(0, 3)
    const bankName = BANCOS[bankCode] || `Banco ${bankCode}`
    const fator = parseInt(digits.slice(5, 9), 10)
    const centavos = parseInt(digits.slice(9, 19), 10)
    const value = !isNaN(centavos) && centavos > 0 ? Math.round(centavos) / 100 : 0
    const dueDate = fatorVencimentoParaData(fator)

    return {
      format: 'boleto',
      badge: 'Boleto Bancário',
      description: `Boleto — ${bankName}`,
      value,
      dueDate,
      categoryHint: 'outros',
      meta: [
        bankName,
        dueDate ? `Venc. ${dueDate.split('-').reverse().join('/')}` : null,
      ].filter(Boolean).join(' • ')
    }
  }

  return null
}

/**
 * Tenta buscar valor total e vencimento da NF3-e / NFCom no portal SVRS via proxy /api/consultar-nfce
 */
export async function consultarDetalhesNF3e(url) {
  if (!url) return null
  try {
    const resp = await fetch('/api/consultar-nfce', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    })
    if (!resp.ok) return null
    const data = await resp.json().catch(() => null)
    const html = data?.xml || ''
    if (!html) return null

    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')
    const txt = doc.body?.textContent || ''

    // Busca valor total a pagar
    let value = 0
    const mVal = txt.match(/(?:total\s+a\s+pagar|valor\s+total|valor\s+da\s+fatura)\s*:?\s*R?\$?\s*([\d.]+,\d{2})/i)
    if (mVal) {
      value = parseFloat(mVal[1].replace(/\./g, '').replace(',', '.')) || 0
    }

    // Busca data de vencimento (DD/MM/YYYY)
    let dueDate = ''
    const mDue = txt.match(/vencimento\s*:?\s*(\d{2})\/(\d{2})\/(20\d{2})/i)
    if (mDue) {
      dueDate = `${mDue[3]}-${mDue[2]}-${mDue[1]}`
    }

    return { value, dueDate }
  } catch {
    return null
  }
}

const PROMPT_CONTA_CONSUMO = `Você é um extrator preciso de faturas e contas brasileiras (Energia Elétrica / DANF3E, Água / Saneamento, Internet / Telefonia, Gás, Boletos, Condomínio).
Analise a foto da conta enviada e retorne APENAS um JSON válido com esta estrutura exata:
{
  "tipoConta": "Energia" | "Água" | "Internet" | "Gás" | "Condomínio" | "Boleto" | "Outros",
  "empresa": "Nome curto da empresa (ex: Equatorial Alagoas, Compesa, Claro)",
  "referencia": "MM/AAAA se houver na fatura (ex: 11/2026), ou string vazia",
  "valor": 0.00,
  "vencimento": "YYYY-MM-DD (ex: 2026-11-12), ou string vazia",
  "categoriaSugerida": "moradia" | "saude" | "educacao" | "transporte" | "outros"
}
Regras:
1. "valor" deve ser o TOTAL A PAGAR em número JSON com ponto decimal (ex: 124.38).
2. "vencimento" deve estar em YYYY-MM-DD.
3. Retorne SOMENTE JSON puro, sem markdown.`

/**
 * Lê uma foto de conta de energia, água, internet ou boleto via Gemini Vision (com descoberta automática de modelo)
 */
export async function lerContaPorFotoIA(imageBase64, mimeType = 'image/jpeg') {
  let apiKey = ''
  try {
    apiKey = (localStorage.getItem('fin_gemini_api_key') || import.meta.env.VITE_GEMINI_API_KEY || '').trim()
  } catch {
    apiKey = (import.meta.env.VITE_GEMINI_API_KEY || '').trim()
  }

  if (!apiKey) {
    throw new Error('Configure sua Gemini API Key em Configurações > Importar para ler fotos de contas.')
  }

  const base64 = String(imageBase64 || '').replace(/^data:[^;]+;base64,/, '').trim()
  if (!base64) throw new Error('Imagem inválida.')

  // Descobre modelos Flash disponíveis para a chave
  let modelos = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash-lite']
  try {
    const listResp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey }
    })
    if (listResp.ok) {
      const listData = await listResp.json().catch(() => null)
      const found = (listData?.models || [])
        .filter(m =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          /gemini/i.test(m.name || '') &&
          !/embedding|tts|imagen|veo|audio|robotics|computer-use/i.test(m.name || '')
        )
        .map(m => String(m.name).replace(/^models\//, ''))
        .sort((a, b) => {
          const score = n => (/flash/i.test(n) ? 100 : 0) + (/3\./i.test(n) ? 40 : /2\.5/i.test(n) ? 20 : 0) - (/lite/i.test(n) ? 5 : 0)
          return score(b) - score(a)
        })
      if (found.length > 0) modelos = Array.from(new Set([...found, ...modelos])).slice(0, 5)
    }
  } catch {
    // usa fallback padrão
  }

  let ultimoErro = null
  for (const modelo of modelos) {
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { text: PROMPT_CONTA_CONSUMO },
            { inlineData: { mimeType, data: base64 } }
          ]
        }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
      })
    })
    const payload = await resp.json().catch(() => null)
    if (!resp.ok) {
      ultimoErro = new Error(payload?.error?.message || `Erro HTTP ${resp.status}`)
      if (resp.status === 404 || resp.status === 429 || resp.status === 503) continue
      throw ultimoErro
    }

    const texto = payload?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim()
    if (!texto) continue

    const parsed = JSON.parse(texto.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/, '').trim())
    const empresa = String(parsed.empresa || '').trim()
    const tipo = String(parsed.tipoConta || 'Conta').trim()
    const ref = String(parsed.referencia || '').trim()
    const val = parseFloat(String(parsed.valor || 0).replace(',', '.')) || 0
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.vencimento || '')) ? parsed.vencimento : ''

    return {
      format: 'foto_conta',
      badge: `Foto IA • ${tipo}`,
      description: `Conta de ${tipo}${empresa ? ` — ${empresa}` : ''}${ref ? ` (${ref})` : ''}`,
      value: Math.round(val * 100) / 100,
      dueDate: due,
      categoryHint: parsed.categoriaSugerida || 'moradia',
      meta: [empresa, ref ? `Ref. ${ref}` : null, due ? `Venc. ${due.split('-').reverse().join('/')}` : null]
        .filter(Boolean)
        .join(' • ')
    }
  }

  throw ultimoErro || new Error('Não foi possível ler a foto da conta.')
}

/**
 * Encontra a categoria do usuário correspondente à sugestão
 */
export function matchCategoryByHint(categories, hint) {
  if (!hint || !Array.isArray(categories) || categories.length === 0) return ''
  const norm = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
  const target = norm(hint)
  const found = categories.find(c => norm(c.name).includes(target))
  return found ? found.name : ''
}
