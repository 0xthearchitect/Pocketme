# Segurança

## Visão geral
A segurança é um pilar transversal do Atlas. Assenta em cifra por omissão,
controlo de acesso baseado em papéis (RBAC), auditoria de todas as operações
sensíveis e no princípio *local-first* que mantém os dados na infraestrutura do
cliente (incluindo a [IA](10_IA.md)).

## Domínios de segurança
- **Autenticação** — identidades, sessões por dispositivo, MFA opcional.
- **Autorização** — RBAC granular por módulo/endpoint.
- **Cifra** — em trânsito (TLS) e em repouso; campos sensíveis cifrados.
- **Comunicação na rede local** — E2EE e mTLS contra MITM (ver secção abaixo).
- **Password Vault** — cofre dedicado com cifra reforçada.
- **Auditoria** — registo imutável de ações relevantes.
- **Isolamento** — separação por empresa/tenant e por permissões no [RAG](11_RAG.md).

## Comunicação segura na rede local (anti-MITM)
A partilha de mensagens do [Workspace Server](04_Workspace_Server.md) (chat tipo
Discord/WhatsApp do [Atlas Personal](21_Edicoes.md)) pode ocorrer em **LAN ou
P2P**. O modelo de ameaça assume uma **rede local hostil**: um atacante no mesmo
segmento pode fazer **ARP/DNS/mDNS spoofing**, redirecionar tráfego e tentar um
**man-in-the-middle**. **Nunca se confia na camada de rede** (IP/hostname); a
confiança é sempre **criptográfica**.

### Princípios
- **Confiar na chave, não no endereço** — cada dispositivo/utilizador tem uma
  identidade de chave pública; peers são autenticados pela chave, nunca por IP,
  hostname ou registo mDNS.
- **Cifra ponta-a-ponta (E2EE)** — as mensagens são cifradas para o destinatário;
  nem o servidor local, nem um intermediário na rede as conseguem ler.
- **Sem confiança implícita na descoberta** — mDNS/descoberta na LAN só indica
  *onde* está um peer; a ligação só se estabelece após autenticação por chave.

### Mecanismos
- **TLS obrigatório também na LAN**, com **mTLS** (autenticação mútua) entre
  dispositivos — nada de tráfego em claro no "porque é rede local".
- **Cifra E2EE** com protocolo de handshake autenticado e **forward secrecy**
  (ex.: Noise / troca de chaves autenticada, ratchet por mensagem).
- **Pinning de chave / TOFU verificado** — *trust-on-first-use* seguido de
  verificação; alerta forte se a chave de um peer conhecido mudar (possível MITM).
- **Verificação fora-de-banda** — "números de segurança"/impressão digital ou
  **QR code** para o utilizador confirmar o contacto pessoalmente.
- **Integridade e anti-replay** — mensagens autenticadas (AEAD) com nonces e
  numeração para impedir adulteração e reenvio.
- **Deteção de anomalias** — mudança de chave, downgrade de cifra ou certificado
  inesperado geram aviso e registo de [auditoria](#auditoria).

### O que isto impede
- Interceção/leitura de mensagens por MITM na LAN → bloqueada por E2EE + mTLS.
- Personificação de um peer via spoofing → falha na autenticação por chave.
- Adulteração/replay em trânsito → detetada por AEAD + anti-replay.

## Requisitos funcionais
- Gestão de utilizadores, papéis e permissões.
- Registo de auditoria pesquisável.
- Cifra de backups ([Cloud](05_Cloud.md)) ponta-a-ponta.
- E2EE + mTLS na partilha de mensagens em LAN/P2P (anti-MITM).
- Verificação de identidade fora-de-banda (impressão digital/QR) entre contactos.

## Requisitos não funcionais
- Segurança por omissão, sem configuração adicional.
- Conformidade com privacidade de dados (ex.: RGPD).
- Princípio do menor privilégio.

## Casos de uso
- Atribuir a um utilizador apenas o módulo POS.
- Investigar quem alterou um documento fiscal.
- A IA responder sem expor dados fora do âmbito do utilizador.

## Fluxos
Pedido → autenticação → RBAC → ação → registo de auditoria.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Modelo RBAC central aplicado pela [API](08_API.md) a todos os módulos.

## APIs relacionadas
`/auth`, `/users`, `/roles`, `/audit`, `/vault`. Ver [08 — API](08_API.md).

## Modelo de dados
Utilizador, Papel, Permissão, Sessão, RegistoAuditoria, SegredoVault. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Administração de utilizadores, papéis e auditoria. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Este documento define a política; aplica-se a todos os componentes.

## Roadmap
MVP: auth + RBAC + auditoria base + TLS/mTLS na LAN. V1: E2EE das mensagens com
forward secrecy e verificação de contactos. V1+: MFA, Vault, cifra de backups.
Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- SSO e integração com diretórios corporativos.
- Deteção de anomalias assistida por IA.

## Notas
Este documento faz parte da documentação mestre do Projeto Atlas.
