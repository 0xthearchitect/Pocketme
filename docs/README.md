# Documentação — Projeto Pocketme

Especificação funcional e técnica da plataforma **Pocketme**: um Sistema Operativo
Empresarial para PMEs — híbrido, *offline-first*, modular e com IA local.

## Princípios transversais
- **Offline First** — funciona sem ligação; sincroniza quando possível.
- **Local First** — os dados vivem primeiro na infraestrutura do cliente.
- **API First** — todas as funcionalidades expostas por API antes da UI.
- **Modular** — componentes acopláveis e substituíveis.
- **Segurança** — cifra, RBAC e auditoria por omissão.
- **IA Local** — Ollama + RAG, sem enviar dados para terceiros.
- **Open-core** — núcleo pessoal open-source e gratuito; negócio pago.

## Edições
- **Pocketme** — open-source e gratuita: self-hosting, mensagens
  (Discord/WhatsApp-like), IA local e automações pessoais.
- **Pocketwork** — paga: suíte de gestão comercial + Cloud + suporte.

Ver [21 — Edições](21_Edicoes.md).

## Índice

### Fundamentos
- [01 — Visão](01_Visao.md)
- [02 — Arquitetura](02_Arquitetura.md)

### Componentes principais
- [03 — Business Server](03_Business_Server.md)
- [04 — Workspace Server](04_Workspace_Server.md)
- [05 — Cloud](05_Cloud.md)

### Clientes
- [06 — Mobile](06_Mobile.md)
- [07 — Desktop](07_Desktop.md)

### Plataforma técnica
- [08 — API](08_API.md)
- [09 — Base de Dados](09_Base_de_Dados.md)

### Inteligência Artificial
- [10 — IA](10_IA.md)
- [11 — RAG](11_RAG.md)
- [12 — Agentes](12_Agentes.md)

### Ecossistema
- [13 — Marketplace](13_Marketplace.md)
- [14 — Segurança](14_Seguranca.md)
- [15 — Modelo Comercial](15_Modelo_Comercial.md)
- [21 — Edições (Personal / Business)](21_Edicoes.md)

### Planeamento e execução
- [16 — Roadmap](16_Roadmap.md)
- [17 — UI/UX](17_UI_UX.md)
- [18 — Fluxos](18_Fluxos.md)
- [19 — Tecnologias](19_Tecnologias.md)
- [20 — Backlog](20_Backlog.md)
- [22 — Plano de Implementação](22_Plano_Implementacao.md)

### Decisões de arquitetura (ADR)
- [ADR-0001 — Stack tecnológica](adr/0001-stack-tecnologica.md)
- [ADR-0002 — Divisão open-core (2 repos)](adr/0002-divisao-open-core.md)

## Convenção dos documentos
Cada documento segue o mesmo esqueleto: Visão geral, Requisitos funcionais,
Requisitos não funcionais, Casos de uso, Fluxos, Permissões, APIs relacionadas,
Modelo de dados, Interface, Segurança, Roadmap e Melhorias futuras. Nem todas as
secções se aplicam a todos os componentes; as não aplicáveis são marcadas como
*N/A*.

Ver também [../Projeto_Pocketme_Plano_Mestre.md](../Projeto_Pocketme_Plano_Mestre.md)
e os [diagramas](../diagrams/README.md).
