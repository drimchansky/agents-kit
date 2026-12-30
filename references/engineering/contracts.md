# Contracts

Apply each check the change touches.

## Service Changes

When a status code, error code, response shape, or id rule changes:

- [ ] Check each consumer in another repository or package.
- [ ] Check that documented contract rows, such as README, DTO, and ADR rows, match the change.

## Clients

- [ ] Compare a client's literals, error-code sets, omitted-field handling, and parsers with the service contract, and each forwarded value with what its receiver accepts. Name unchecked values.
