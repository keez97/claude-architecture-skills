"""Imports every module's models so that `Base.metadata` knows all tables.

Used wherever the whole schema is needed: migrations, scripts and tests.
"""

from app.accounts import models as accounts_models  # noqa: F401
from app.attachments import models as attachments_models  # noqa: F401
from app.audit import models as audit_models  # noqa: F401
from app.auth import models as auth_models  # noqa: F401
from app.core import outbox, sequences  # noqa: F401
from app.core.db import Base
from app.crews import models as crews_models  # noqa: F401
from app.customers import models as customers_models  # noqa: F401
from app.integrations import models as integrations_models  # noqa: F401
from app.invoicing import models as invoicing_models  # noqa: F401
from app.jobs import models as jobs_models  # noqa: F401
from app.parts import models as parts_models  # noqa: F401
from app.payments import models as payments_models  # noqa: F401
from app.quotes import models as quotes_models  # noqa: F401
from app.scheduling import models as scheduling_models  # noqa: F401
from app.search import models as search_models  # noqa: F401

metadata = Base.metadata
