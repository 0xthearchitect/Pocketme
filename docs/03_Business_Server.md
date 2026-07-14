# Business Server

## Visão geral
O **Business Server** é o núcleo de gestão comercial do Atlas. Concentra a
operação de negócio de uma PME: ponto de venda, gestão de stock e inventário,
clientes, compras, fornecedores, faturação e relatórios. Corre localmente
(*offline-first*) e expõe tudo pela [API](08_API.md).

> **Edição:** este componente pertence ao **Atlas Business (pago)**. O núcleo de
> comunicação e IA local é gratuito no **Atlas Personal (open-source)**. Ver
> [21 — Edições](21_Edicoes.md).

## Módulos
- **POS** — vendas em balcão, sessões de caixa, formas de pagamento, devoluções.
- **Stock** — quantidades por artigo/armazém, movimentos, alertas de mínimos.
- **Inventário** — contagens, ajustes, valorização.
- **Clientes** — ficha, histórico, saldos, segmentação (CRM leve).
- **Compras** — encomendas a fornecedores, receções, custos.
- **Fornecedores** — ficha, condições, histórico de compras.
- **Faturação** — documentos fiscais, séries, impostos, notas de crédito.
- **Relatórios** — vendas, margens, stock, top produtos/clientes.

## Requisitos funcionais
- Registar vendas offline e sincronizar depois.
- Atualizar stock automaticamente em vendas, compras e ajustes.
- Emitir documentos de faturação com numeração sequencial e impostos.
- Gerir clientes e fornecedores com histórico completo.
- Produzir relatórios operacionais e financeiros.

## Requisitos não funcionais
- POS responsivo mesmo com base de dados grande.
- Integridade transacional em vendas e movimentos de stock.
- Conformidade fiscal configurável por país/região.

## Casos de uso
- Operador realiza uma venda no POS e o stock desce em tempo real.
- Gestor cria uma encomenda de compra e regista a receção.
- Emissão de fatura a partir de uma venda com IVA correto.

## Fluxos
Venda → movimento de stock → documento de faturação → relatório.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Papéis: Operador de caixa, Gestor de stock, Financeiro, Administrador.
Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
`/sales`, `/products`, `/stock`, `/inventory`, `/customers`, `/purchases`,
`/suppliers`, `/invoices`, `/reports`. Ver [08 — API](08_API.md).

## Modelo de dados
Entidades: Produto, Artigo/Variante, Armazém, MovimentoStock, Venda, LinhaVenda,
Cliente, Fornecedor, Compra, Fatura, SessãoCaixa. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
POS otimizado para toque/teclado; back-office para gestão. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Auditoria de todas as operações financeiras e de stock. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
MVP: POS + Stock + Clientes + Faturação. V1+: Compras, Inventário avançado,
Relatórios. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Multi-armazém e transferências entre lojas.
- Integração com balanças, gavetas e leitores de código de barras.
- Previsão de reposição assistida por [IA](10_IA.md).

## Notas
Este documento faz parte da documentação mestre do Projeto Atlas.
