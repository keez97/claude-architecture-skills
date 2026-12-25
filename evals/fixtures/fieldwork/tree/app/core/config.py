"""Application settings.

Every setting is read once from the environment (or a local `.env` file) into
the `settings` object below. Import `settings` wherever a value is needed.
"""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg://fieldwork:fieldwork@localhost:5432/fieldwork"
    db_pool_size: int = 5
    db_max_overflow: int = 5

    token_ttl_hours: int = 72
    password_min_length: int = 10

    default_currency: str = "GBP"
    default_tax_rate_bp: int = 2000
    default_region: str = "england-wales"
    default_timezone: str = "Europe/London"
    invoice_due_days: int = 14
    quote_valid_days: int = 30

    public_base_url: str = "https://app.fieldwork.example"

    email_api_url: str = "https://api.mailrelay.example/v1/send"
    email_api_key: str = ""
    email_from: str = "Fieldwork <no-reply@fieldwork.example>"
    email_timeout_seconds: float = 10.0

    payments_webhook_secret: str = ""
    payments_webhook_tolerance_seconds: int = 300

    xero_api_url: str = "https://api.xero.com/api.xro/2.0"
    xero_webhook_key: str = ""
    quickbooks_api_url: str = "https://quickbooks.api.intuit.com/v3"
    quickbooks_webhook_token: str = ""
    accounting_timeout_seconds: float = 20.0

    outbox_max_attempts: int = 6
    outbox_retry_base_seconds: int = 30

    search_result_limit: int = 25


settings = Settings()
