export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') {
    return res.status(200).end()
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' })
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
    let url = String(body?.url || '').trim()
    const chave = String(body?.chave || '').trim()

    if (!url && chave) {
      url = `http://nfce.sefaz.pe.gov.br/nfce-web/consultarNFCe?p=${chave}|2|1`
    }

    if (!url) {
      return res.status(400).json({ error: 'URL ou chave da nota não informada.' })
    }

    url = url.replace(/%7C/gi, '|')

    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    const isSefaz =
      host.endsWith('.gov.br') &&
      (host.includes('sefaz') || host.includes('fazenda') || host.includes('nfce') || host.includes('nfe') || host.includes('sefa') || host.includes('svrs'))

    if (!isSefaz) {
      return res.status(400).json({ error: 'Domínio não permitido. Informe uma URL oficial da SEFAZ (.gov.br).' })
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'application/xml, text/xml, text/html, */*'
        }
      })

      const texto = await response.text()
      if (!response.ok) {
        return res.status(response.status).json({
          error: `SEFAZ respondeu com status ${response.status}`,
          xml: texto
        })
      }

      return res.status(200).json({ xml: texto })
    } finally {
      clearTimeout(timeout)
    }
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Erro ao consultar SEFAZ.' })
  }
}
