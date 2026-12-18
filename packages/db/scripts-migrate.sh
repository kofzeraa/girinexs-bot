#!/bin/sh
# Usa migrações versionadas quando existirem; no primeiro deploy (sem pasta migrations) cria o schema com db push.
if [ -d prisma/migrations ] && [ "$(ls -A prisma/migrations 2>/dev/null)" ]; then
  npx prisma migrate deploy
else
  echo "Sem migrações versionadas: aplicando schema com 'prisma db push'"
  npx prisma db push --skip-generate
fi
