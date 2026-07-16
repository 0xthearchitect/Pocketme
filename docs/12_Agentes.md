# Agentes

## Visão geral
Os **Agentes** são automações de IA multi-passo que executam tarefas sobre a
plataforma usando ferramentas (endpoints da [API](08_API.md)) e o conhecimento
do [RAG](11_RAG.md). Correm localmente sob supervisão e dentro das permissões do
utilizador que os aciona.

## Requisitos funcionais
- Definir agentes com objetivo, ferramentas e limites.
- Encadear passos (planear → agir → observar).
- Chamar ferramentas/endpoints de forma controlada.
- Registar cada ação para auditoria e reversão.

## Requisitos não funcionais
- Execução determinística e observável.
- Limites de custo/tempo por execução.
- Sandbox: agentes nunca excedem as permissões do utilizador.

## Casos de uso
- "Cria tarefas a partir deste ticket e notifica o responsável."
- "Gera um resumo semanal de vendas e publica na wiki."
- "Alerta quando o stock de X ficar abaixo do mínimo."

## Fluxos
Objetivo → plano → chamadas de ferramentas → verificação → resultado auditável.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Agente herda e nunca ultrapassa o RBAC do utilizador. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
`/ai/agents`, mais os endpoints usados como ferramentas. Ver [08 — API](08_API.md).

## Modelo de dados
Definição do agente, execuções, passos e registos de ferramenta. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Consola de agentes com histórico e aprovação de ações. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Aprovação humana para ações sensíveis; auditoria completa. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
V2: agentes assistidos com aprovação. V3 Enterprise: agentes agendados.
Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Biblioteca de agentes no [Marketplace](13_Marketplace.md).
- Agentes acionados por eventos e agendamentos.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
