CLUSTER_SCRIPT=docker/entrypoints/app-dev-entrypoint.sh

up:
	@bash $(CLUSTER_SCRIPT)

seed-keycloak:
	@[ $$(ls -1 seeds/keycloak/*.json 2>/dev/null | wc -l) -gt 0 ] || (echo "No realm export found in seeds/keycloak. Add an export from Keycloak first."; exit 1)
	@docker compose -f docker-compose.func.yml stop keycloak >/dev/null 2>&1 || true
	@docker compose -f docker-compose.func.yml rm -f -s keycloak >/dev/null 2>&1 || true
	@docker volume rm portabase-dev-func_keycloak-data >/dev/null 2>&1 || true
	@docker compose -f docker-compose.func.yml up -d keycloak
	@echo "Keycloak seed import triggered from seeds/keycloak/*.json"

seed-pocket:
	@[ -f seeds/pocket-id/portabase.zip ] || (echo "No export found in seeds/pocket-id. Add an export from Pocket ID first."; exit 1)
	@docker compose -f docker-compose.func.yml stop pocket-id >/dev/null 2>&1 || true
	@docker compose -f docker-compose.func.yml rm -f -s pocket-id >/dev/null 2>&1 || true
	@docker volume rm portabase-dev-func_pocket-id-data >/dev/null 2>&1 || true
	@docker compose -f docker-compose.func.yml run --rm -v $$(pwd)/seeds/pocket-id/portabase.zip:/tmp/portabase.zip pocket-id ./pocket-id import --yes --path /tmp/portabase.zip >/dev/null
	@docker compose -f docker-compose.func.yml up -d pocket-id
	@sleep 2
	@docker compose -f docker-compose.func.yml exec pocket-id ./pocket-id one-time-access-token admin
	@echo "Pocket ID data restored from seeds/pocket-id/portabase.zip"

seed-auth: seed-keycloak seed-pocket

pocket-token:
	@docker compose -f docker-compose.func.yml exec pocket-id ./pocket-id one-time-access-token admin

export-pocket:
	@echo "Exporting Pocket ID data to seeds/pocket-id/portabase.zip..."
	@mkdir -p ./seeds/pocket-id
	@docker compose -f docker-compose.func.yml exec pocket-id ./pocket-id export --path /tmp/portabase-export.zip
	@docker compose -f docker-compose.func.yml cp pocket-id:/tmp/portabase-export.zip ./seeds/pocket-id/portabase.zip
	@docker compose -f docker-compose.func.yml exec pocket-id rm /tmp/portabase-export.zip
	@echo "Pocket ID data exported to seeds/pocket-id/portabase.zip"

export-keycloak:
	@echo "Exporting Keycloak configuration and users to seeds/keycloak/*.json..."
	@mkdir -p ./seeds/keycloak
	@rm -f ./seeds/keycloak/*.json
	@docker compose -f docker-compose.func.yml stop keycloak >/dev/null 2>&1
	@docker rm -f kc-exporter >/dev/null 2>&1 || true
	@docker compose -f docker-compose.func.yml run --name kc-exporter keycloak export --dir /tmp/kc-export --users realm_file
	@docker cp kc-exporter:/tmp/kc-export/. ./seeds/keycloak/
	@docker rm -f kc-exporter >/dev/null 2>&1
	@docker compose -f docker-compose.func.yml start keycloak >/dev/null 2>&1
	@echo "Keycloak configuration and users exported to seeds/keycloak/*.json"

seed-blob:
	@chmod +x seeds/azurite/azurite-seed.sh
	@bash seeds/azurite/azurite-seed.sh

list-blob:
	@chmod +x seeds/azurite/azurite-list.sh
	@bash seeds/azurite/azurite-list.sh

# FTPS testing against the local SFTPGo (docker-compose.yml). Its cert is self-signed and generated
# on first start, so rclone must be told to trust it. RCLONE_CA_CERT makes rclone trust ONLY this
# cert: HTTPS storages with real certs (Google Drive, AWS S3...) fail while it is set.
# SSL_CERT_FILE does not work for this on macOS.
SFTPGO_CA=private/sftpgo-ftps.crt

sftpgo-cert:
	@mkdir -p private
	@docker compose cp sftpgo:/var/lib/sftpgo/tls/server.crt $(SFTPGO_CA)
	@echo "SFTPGo FTPS cert copied to $(SFTPGO_CA)"
	@echo "Start dev with: make dev-ftps (or RCLONE_CA_CERT=$$(pwd)/$(SFTPGO_CA) pnpm dev)"

dev-ftps: sftpgo-cert
	@RCLONE_CA_CERT=$$(pwd)/$(SFTPGO_CA) pnpm dev

kill:
	lsof -tiTCP:8887 -sTCP:LISTEN | xargs kill