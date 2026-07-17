# Base de Dados

## Visão geral
A camada de dados do Pocketme combina três repositórios: uma **base relacional**
(fonte de verdade transacional), um **índice vetorial** (para [RAG](11_RAG.md) e
pesquisa semântica) e um **armazenamento de ficheiros** (documentos, anexos).
Toda a operação é *local-first*; a [Cloud](05_Cloud.md) apenas replica.

## Requisitos funcionais
- Persistir entidades de negócio e de trabalho.
- Suportar transações ACID em vendas e stock.
- Manter metadados de sincronização por registo.
- Indexar conteúdo para pesquisa semântica.

## Requisitos não funcionais
- Integridade referencial e transacional.
- Migrações versionadas.
- Desempenho de leitura para relatórios e POS.

## Entidades principais
- **Negócio**: Produto, Stock, Movimento, Venda, Fatura, Cliente, Fornecedor, Compra.
- **Trabalho**: Canal, Mensagem, Projeto, Tarefa, Ticket, PáginaWiki, Documento, Evento, SegredoVault.
- **Plataforma**: Utilizador, Papel, Permissão, Auditoria, RegistoSync, Licença,
  Definição (chave/valor — ex.: teto de disco, ver [07 — Desktop](07_Desktop.md)).

## Casos de uso
- Escrita transacional de venda + movimento de stock.
- Consulta vetorial para responder a pergunta da [IA](10_IA.md).
- Resolução de conflito na sincronização.

## Fluxos
Escrita local → log de alterações → sync → índice vetorial atualizado.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Acesso mediado pela [API](08_API.md); sem acesso direto pelos clientes.
Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
Todas as operações passam pela [API](08_API.md).

## Modelo de dados
Esquema relacional normalizado + coleções vetoriais associadas por origem.

## Interface
N/A (camada interna). Ferramentas de administração para migrações e backups.

## Segurança
Cifra em repouso, campos sensíveis cifrados, auditoria. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
MVP: esquema relacional + ficheiros. V1+: índice vetorial e metadados de sync.
Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Particionamento por empresa/tenant.
- Retenção e arquivo automático de dados antigos.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
