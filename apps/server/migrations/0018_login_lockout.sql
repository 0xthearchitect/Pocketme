-- Lockout por conta: trava a força-bruta de passwords que o rate-limit por IP
-- (Fastify, no /auth/login) não apanha quando o atacante roda de IP. Já se
-- registava user.login_failed na auditoria; agora atua-se sobre ele.
--
--   failed_login_count — falhas consecutivas desde o último login com sucesso.
--   locked_until       — ISO timestamp; enquanto > agora, o login é recusado
--                        (429) sem sequer verificar a password. NULL = livre.
--
-- Um login com sucesso zera ambos (core/auth.ts → clearFailedLogins), e um
-- reset de password por admin também desbloqueia — dá uma saída a quem se
-- trancou fora sem ter de esperar o backoff.
ALTER TABLE users ADD COLUMN failed_login_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TEXT;
