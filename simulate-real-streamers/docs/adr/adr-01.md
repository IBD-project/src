# ADR-001: Unified launch endpoint for Docker Swarm services with one-time configuration

## Status
Accepted. Storage backend (Redis) superseded by [ADR-003](adr-03.md)

## Date
<YYYY-MM-DD>

## Context
The system manages Docker Swarm service lifecycles (start, remove, relaunch) identified by `{id}`.
Each service requires environment variable configuration stored in-memory in Redis.
A core business constraint states that once written, service configuration cannot be overwritten.
The UI must provide an interface allowing an operator to configure a service exactly once, while
permitting subsequent starts, removals, and relaunches without re-entering parameters.

Two API interaction patterns were evaluated for the "start service" critical path: split
configuration and launch endpoints, or a single launch endpoint with optional configuration.

## Decision
Adopt a unified launch endpoint with optional configuration.

This guarantees atomic state management across Redis and Docker Swarm while keeping orchestration
logic on the backend rather than delegating multi-step coordination to the client. It prevents
orphaned, immutable configurations in Redis.

Endpoints:
- `GET /svc/{id}/config`
- `POST /svc` payload: `{"id": UUID, "config": Optional<ConfigStruct>}`
- `GET /svc/{id}` (retrieves Docker Swarm service state)
- `DELETE /svc/{id}` (removes the service)

Execution flow:
- UI sends `GET /svc/{id}/config`.
- If `404 NOT_FOUND` is returned, the UI displays a modal prompting for configuration values.
- UI sends `POST /svc` with `{ "id": "<UUID>", "config": { ... } }`.
- If `200 OK` is returned, the UI sends `POST /svc` with `{ "id": "<UUID>" }` (omitting `config`).

## Alternatives Considered

### Split endpoints
Endpoints:
- `POST /svc/{id}/config`
- `GET /svc/{id}/config`
- `POST /svc/{id}` (launches the service)
- `GET /svc/{id}` (retrieves Docker Swarm service state)
- `DELETE /svc/{id}` (removes the service)

Execution flow:
- UI sends `GET /svc/{id}/config`.
- If `404 NOT_FOUND` is returned, the UI displays a modal prompting for configuration values.
- UI sends `POST /svc/{id}/config` with the provided values.
- UI sends `POST /svc/{id}` to launch the service.
- If `GET /svc/{id}/config` returns `200 OK`, the UI displays the configuration and proceeds directly
  to sending `POST /svc/{id}`.

Assessment:
- Cons: If the client disconnects between the configuration and launch requests, an immutable,
  broken configuration is left in Redis.
- Cons: The UI must handle partial failures across the distinct configuration and execution stages.
- Cons: Concurrent requests targeting the same service identifier cannot be handled atomically on
  the server in a single request.
- Cons: Uses non-standard path-parameter creation routes instead of `POST /svc` as a resource
  factory.
- Rejected: Leaves orphaned configurations in Redis and delegates multi-step coordination to the
  client.

## Consequences

### Positive
- Prevents orphaned configurations: If Docker Swarm service creation fails after configuration
  persistence, the backend can roll back the Redis key within the same request lifecycle.
- Eliminates client-side distributed transactions: The UI is not responsible for handling partial
  failures across distinct configuration and execution stages.
- Reduces race conditions: Concurrent requests targeting the same service identifier can be handled
  atomically on the server using Redis primitives such as `SET ... NX`.
- Aligns with standard REST semantics: `POST /svc` acts as a resource factory returning `201 Created`
  with a `Location: /svc/{id}` header, avoiding non-standard path-parameter creation routes.

### Negative
- Payload polymorphism: The backend must support conditional schema validation on `POST /svc`,
  verifying that `config` is present when no prior record exists, and rejected or ignored when one
  does exist.
- Higher endpoint complexity: Backend implementation must coordinate validation, Redis
  storage, Swarm provisioning, and compensation logic in a single handler.
