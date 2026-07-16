# Fluxos

## Visão geral
Este documento reúne os fluxos de ponta a ponta que atravessam vários
componentes do Pocketme. Todos assumem operação *offline-first*: a ação ocorre
localmente e sincroniza depois.

## Fluxo — Venda (POS)
1. Operador seleciona artigos no [POS](03_Business_Server.md).
2. Regista pagamento → cria Venda (transação ACID).
3. Stock desce automaticamente (MovimentoStock).
4. Emite documento de [faturação](03_Business_Server.md).
5. Se offline, entra na fila de sync para a [Cloud](05_Cloud.md).

## Fluxo — Suporte
1. Cliente/utilizador abre um [ticket](04_Workspace_Server.md).
2. Sistema aplica SLA e notifica o responsável.
3. Agente cria [tarefas](04_Workspace_Server.md) associadas.
4. Resolução é documentada na [wiki](04_Workspace_Server.md).

## Fluxo — Pergunta à IA
1. Utilizador pergunta no chat de [IA](10_IA.md).
2. [RAG](11_RAG.md) recupera contexto filtrado por permissões.
3. Modelo Ollama gera resposta com citações.
4. Ação registada para auditoria.

## Fluxo — Sincronização
1. Alteração local → log de alterações.
2. Fila de sync envia para a [Cloud](05_Cloud.md).
3. Resolução de conflitos determinística.
4. Outras instâncias recebem a atualização.

## Fluxo — Autorização (transversal)
Pedido → autenticação → RBAC → ação → auditoria. Ver [14 — Segurança](14_Seguranca.md).

## Requisitos funcionais
- Cada fluxo funciona offline e é idempotente na sincronização.

## Requisitos não funcionais
- Rastreabilidade e reversibilidade de ações sensíveis.

## Casos de uso / Permissões / APIs / Modelo de dados / Interface / Segurança
Ver os documentos dos componentes envolvidos e [08 — API](08_API.md).

## Roadmap
Fluxos evoluem com o [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Diagramas BPMN/sequência em [../diagrams](../diagrams/README.md).

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
