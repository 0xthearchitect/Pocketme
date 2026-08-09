# Business Server

## Overview
The **Business Server** is Pocketme's commercial management core. It gathers a
small company's business operation: point of sale, stock and inventory,
customers, purchasing, suppliers, invoicing and reports. It runs locally
(*offline-first*) and exposes everything through the [API](08_API.md).

> **Edition:** this component belongs to **Pocketwork (paid)**. The
> communication and local AI core is free in **Pocketme (open-source)**. See
> [21 — Editions](21_Editions.md).

## Modules
- **POS** — counter sales, till sessions, payment methods, returns.
- **Stock** — quantities per item and warehouse, movements, low-stock alerts.
- **Inventory** — counts, adjustments, valuation.
- **Customers** — records, history, balances, segmentation (a light CRM).
- **Purchasing** — supplier orders, receipts, costs.
- **Suppliers** — records, terms, purchase history.
- **Invoicing** — tax documents, series, taxes, credit notes.
- **Reports** — sales, margins, stock, top products and customers.

## Functional requirements
- Record sales offline and synchronise later.
- Update stock automatically on sales, purchases and adjustments.
- Issue invoicing documents with sequential numbering and taxes.
- Manage customers and suppliers with full history.
- Produce operational and financial reports.

## Non-functional requirements
- A responsive POS even with a large database.
- Transactional integrity across sales and stock movements.
- Tax compliance configurable per country or region.

## Use cases
- An operator makes a sale at the POS and stock drops in real time.
- A manager creates a purchase order and records its receipt.
- An invoice is issued from a sale with the correct tax.

## Flows
Sale → stock movement → invoicing document → report. See
[18 — Flows](18_Flows.md).

## Permissions
Roles: till operator, stock manager, finance, administrator. See
[14 — Security](14_Security.md).

## Related APIs
`/sales`, `/products`, `/stock`, `/inventory`, `/customers`, `/purchases`,
`/suppliers`, `/invoices`, `/reports`. See [08 — API](08_API.md).

## Data model
Entities: Product, Item/Variant, Warehouse, StockMovement, Sale, SaleLine,
Customer, Supplier, Purchase, Invoice, TillSession. See
[09 — Database](09_Database.md).

## Interface
A POS optimised for touch and keyboard; a back office for management. See
[17 — UI/UX](17_UI_UX.md).

## Security
Auditing of every financial and stock operation. See
[14 — Security](14_Security.md).

## Roadmap
MVP: POS, Stock, Customers and Invoicing. V1 onwards: Purchasing, advanced
Inventory, Reports. See [16 — Roadmap](16_Roadmap.md).

## Future improvements
- Multi-warehouse and transfers between shops.
- Integration with scales, cash drawers and barcode scanners.
- Replenishment forecasting assisted by [AI](10_AI.md).

## Notes
This document is part of the Pocketme master documentation.
