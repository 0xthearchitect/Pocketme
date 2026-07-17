# UI/UX

## Visão geral
A experiência do Pocketme deve fazer sentir uma plataforma única, apesar de
modular. Prioriza clareza operacional (POS rápido, back-office denso),
consistência entre clientes — hoje só o [Desktop](07_Desktop.md); a mesma
linguagem visual deve estender-se a [Mobile](06_Mobile.md) e a um cliente Web
quando existirem — e um estado offline sempre visível e confiável.

## Princípios de design
- **Consistência** — mesma linguagem visual em todos os módulos e clientes.
- **Offline visível** — o utilizador sabe sempre o estado de sincronização.
- **Eficiência** — atalhos, poucos cliques nas tarefas frequentes.
- **Acessibilidade** — contraste, teclado, tamanhos adaptáveis.
- **IA embebida** — assistente disponível no contexto de cada módulo.

## Requisitos funcionais
- Navegação unificada entre módulos ativos.
- Indicador de estado offline/sincronização.
- Temas claro/escuro.

## Requisitos não funcionais
- UI responsiva e performante.
- Adaptação a toque (Mobile) e a densidade (Desktop).

## Casos de uso
- Operador conclui uma venda em poucos toques no POS.
- Utilizador alterna entre chat e tarefas sem perder contexto.

## Fluxos
Padrões de navegação e estados de erro/offline. Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
A UI adapta-se ao RBAC: mostra apenas o permitido. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Consome a [API](08_API.md); sem lógica de negócio no cliente.

## Modelo de dados
N/A (camada de apresentação). Estado local para offline. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Design system partilhado (componentes, tokens, ícones).

## Segurança
Não expõe dados fora do âmbito; sessão e bloqueio visíveis. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
MVP: design system + Desktop. V1: Mobile + temas. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Personalização de dashboards por utilizador.
- Comandos em linguagem natural na UI.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
