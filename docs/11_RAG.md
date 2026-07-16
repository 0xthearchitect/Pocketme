# RAG

## Visão geral
O **RAG** (Retrieval-Augmented Generation) é o mecanismo que dá à [IA](10_IA.md)
respostas fundamentadas nos dados reais do cliente. Indexa conteúdo (wiki,
documentos, tickets, registos de negócio) em embeddings e recupera os trechos
mais relevantes para cada pergunta — tudo localmente.

## Pipeline
1. **Ingestão** — extrair texto de documentos, wiki, mensagens, registos.
2. **Chunking** — dividir em fragmentos com metadados e permissões.
3. **Embeddings** — gerar vetores com modelo local (Ollama).
4. **Indexação** — guardar no índice vetorial ([09 — Base de Dados](09_Base_de_Dados.md)).
5. **Recuperação** — pesquisa por similaridade filtrada por permissões.
6. **Geração** — o modelo responde citando as fontes recuperadas.

## Requisitos funcionais
- Indexar múltiplas fontes de conteúdo.
- Reindexar de forma incremental ao alterar dados.
- Filtrar resultados pelas permissões do utilizador.
- Devolver respostas com citações rastreáveis.

## Requisitos não funcionais
- Processamento totalmente local (privacidade).
- Indexação incremental eficiente.
- Recuperação de baixa latência.

## Trade-off: E2EE vs. indexação de conteúdo
As mensagens do [Workspace Server](04_Workspace_Server.md) são **cifradas
ponta-a-ponta (E2EE)** para resistir a MITM na rede local (ver
[14 — Segurança](14_Seguranca.md#comunicação-segura-na-rede-local-anti-mitm)).
Isso significa que **o servidor local não consegue ler o texto** — logo, não o
pode indexar nem gerar embeddings a partir dele. Há uma tensão direta entre a
garantia de E2EE e a capacidade de pesquisa/IA sobre mensagens.

### Opções
1. **Indexação no cliente (recomendada para E2EE)** — o conteúdo é decifrado no
   dispositivo do utilizador, onde os embeddings/índice são gerados e guardados
   **cifrados** (índice por-utilizador/por-dispositivo). O servidor nunca vê o
   texto em claro. Custo: índice não partilhado entre utilizadores; reindexação
   por dispositivo.
2. **Indexação no servidor (sem E2EE nesse conteúdo)** — aplica-se apenas a
   conteúdo **não** E2EE (wiki, documentação, registos de negócio), onde o
   servidor é legitimamente detentor dos dados. Mais simples e partilhável, mas
   inadequado para mensagens privadas.

### Regra
- **Conteúdo E2EE (mensagens diretas/privadas)** → **só indexação no cliente**.
- **Conteúdo não-E2EE (wiki, docs, negócio)** → indexação no servidor, filtrada
  por [permissões](14_Seguranca.md).
- O índice E2EE herda a proteção das mensagens: cifrado em repouso e nunca
  exposto a outro utilizador ou a um MITM.

## Casos de uso
- Responder a "onde está a política de devoluções?" com citação da wiki.
- Contextualizar um resumo com documentos relacionados.

## Fluxos
Alteração de conteúdo → reindexação → disponível para pesquisa/geração.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Filtragem por ACL antes da recuperação: o utilizador só "vê" o que pode aceder.
Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
`/ai/search`, `/ai/index`. Ver [08 — API](08_API.md).

## Modelo de dados
Fragmentos, embeddings, metadados de origem e ACL. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Resultados com fontes citadas na UI de [IA](10_IA.md). Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Isolamento de dados por permissões na recuperação. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
V1: ingestão + pesquisa semântica. V2: reindexação incremental e citações.
Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Reranking e recuperação híbrida (léxica + vetorial).
- Grafo de conhecimento sobre entidades do negócio.
- Modelos de embedding executáveis no cliente para indexar conteúdo E2EE sem
  sobrecarregar dispositivos modestos.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
