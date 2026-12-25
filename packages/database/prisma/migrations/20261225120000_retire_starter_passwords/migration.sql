-- A location account that nobody has taken over yet no longer has a password. Its
-- administrator gives the person a set-up link (People, First sign-in links), which is
-- the only way in until that person has chosen an email and a password.
--
-- The value is the hash of a random string that was never shown or stored, so it matches
-- no password. Accounts that finished their set-up are not touched. Safe to run again.
UPDATE "users"
SET "password_hash" = '$argon2id$v=19$m=65536,t=3,p=4$4dKyX11JqlSE/2HlPaRm5g$Rw76ExA49IOY6atQ8XTKd+smm4ypl4TbuV4K+cpcGGE'
WHERE "must_setup_credentials" = true
  AND "deleted_at" IS NULL
  AND "email" LIKE '%@riotcolor.com';
