/**
 * Rate-limit em memória, janela deslizante por chave (ex.: userId no chat).
 *
 * Não é uma fronteira de segurança dura — o contador vive no processo e
 * reinicia com ele. Serve o que precisa: travar flood de mensagens. Um servidor
 * pessoal tem poucos utilizadores, por isso o custo de memória é irrelevante.
 */
const hits = new Map<string, number[]>();

/**
 * Regista uma tentativa e diz se cabe no limite: até `perWindow` acessos por
 * `windowMs`. Uma tentativa rejeitada não conta para a janela (não te empurra o
 * desbloqueio para a frente por bateres à porta).
 */
export function allow(key: string, perWindow: number, windowMs: number): boolean {
  const at = Date.now();
  const cutoff = at - windowMs;
  const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= perWindow) {
    hits.set(key, recent);
    return false;
  }
  recent.push(at);
  hits.set(key, recent);
  return true;
}

/** Só para testes: limpa o estado entre casos. */
export function resetRateLimits(): void {
  hits.clear();
}
