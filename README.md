# Servia_BE

API de Servia, hecha con NestJS y Firebase (Authentication, Firestore y Cloud Messaging).

Es la única pieza que escribe en la base de datos y la que aplica las reglas de negocio: cuentas, servicios, horarios, disponibilidad, reservas y avisos. La usan la app del cliente (`Servia_Movil`) y el panel del negocio (`Servia_UI`).

## Parte de Servia

| Repo | Qué es |
|---|---|
| [Servia_BE](https://github.com/akirasoftutl/Servia_BE) | API (NestJS + Firebase) |
| [Servia_UI](https://github.com/akirasoftutl/Servia_UI) | Panel del negocio (PWA con React + Vite) |
| [Servia_Movil](https://github.com/akirasoftutl/Servia_Movil) | App del cliente (Flutter) |
| [Servia_Contexto](https://github.com/akirasoftutl/Servia_Contexto) | Documentación, historias de usuario y contexto del proyecto |

El alcance del MVP, las reglas de negocio y las decisiones del proyecto están en [Servia_Contexto](https://github.com/akirasoftutl/Servia_Contexto).

## Ramas

- `main`: lo entregable. Solo recibe `dev` al cierre de cada sprint.
- `dev`: integración y QA. Es la rama por defecto.
- Una rama por issue (`feature/`, `fix/`, `chore/`, `docs/`) que sale de `dev` y regresa a `dev` con un pull request.

El paso a paso está en la [guía de Git](https://github.com/akirasoftutl/Servia_Contexto/blob/main/docs/flujo-de-trabajo-git.md).

## Cómo correrlo

Se documenta en el Sprint 0, cuando exista el proyecto base.
