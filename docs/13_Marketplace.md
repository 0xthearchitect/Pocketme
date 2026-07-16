# Marketplace

## Visão geral
O **Marketplace** é o ecossistema de extensibilidade do Pocketme: um catálogo de
módulos, integrações e agentes que se instalam sobre a plataforma modular.
Distribuído pela [Cloud](05_Cloud.md), mas com módulos a correr localmente.

## Requisitos funcionais
- Catálogo de módulos com descrição, versão e permissões pedidas.
- Instalação, atualização e remoção de módulos.
- Ativação/desativação por empresa.
- Publicação de módulos de terceiros (parceiros).

## Requisitos não funcionais
- Módulos isolados e com permissões declaradas.
- Compatibilidade verificada com a versão da plataforma.
- Assinatura/verificação de integridade dos pacotes.

## Casos de uso
- Empresa instala um módulo de integração fiscal específico do país.
- Parceiro publica um agente de IA especializado.
- Administrador desativa um módulo sem afetar os restantes.

## Fluxos
Descoberta → verificação de compatibilidade/permissões → instalação → ativação.
Ver [18 — Fluxos](18_Fluxos.md).

## Permissões
Só administradores instalam; módulos declaram o que pedem. Ver [14 — Segurança](14_Seguranca.md).

## APIs relacionadas
`/marketplace`, `/modules`. Ver [08 — API](08_API.md).

## Modelo de dados
Módulo, Versão, Instalação, PermissõesPedidas, Publicador. Ver [09 — Base de Dados](09_Base_de_Dados.md).

## Interface
Loja com pesquisa, categorias e gestão de módulos instalados. Ver [17 — UI/UX](17_UI_UX.md).

## Segurança
Pacotes assinados; sandbox de permissões; revisão de publicadores. Ver [14 — Segurança](14_Seguranca.md).

## Roadmap
V2: catálogo e instalação de módulos oficiais. V3 Enterprise: módulos de
terceiros e monetização. Ver [16 — Roadmap](16_Roadmap.md).

## Melhorias futuras
- Programa de parceiros e partilha de receita.
- Classificações e avaliações de módulos.

## Notas
Este documento faz parte da documentação mestre do Projeto Pocketme.
