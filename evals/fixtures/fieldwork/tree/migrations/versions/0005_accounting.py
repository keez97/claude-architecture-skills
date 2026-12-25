"""Accounting connections and export records.

Revision ID: 0005
Revises: 0004
"""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('accounting_connections',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('business_id', sa.Integer(), nullable=False),
    sa.Column('provider', sa.String(length=20), nullable=False),
    sa.Column('external_org_id', sa.String(length=80), nullable=False),
    sa.Column('access_token', sa.Text(), nullable=False),
    sa.Column('refresh_token', sa.Text(), nullable=True),
    sa.Column('token_expires_at', sa.DateTime(), nullable=True),
    sa.Column('sales_account_code', sa.String(length=40), nullable=True),
    sa.Column('is_active', sa.Boolean(), nullable=False),
    sa.Column('last_export_at', sa.DateTime(), nullable=True),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.Column('updated_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['business_id'], ['businesses.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_accounting_connections_business_id'), 'accounting_connections', ['business_id'], unique=False)
    op.create_index(op.f('ix_accounting_connections_external_org_id'), 'accounting_connections', ['external_org_id'], unique=False)
    op.create_table('accounting_exports',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('business_id', sa.Integer(), nullable=False),
    sa.Column('connection_id', sa.Integer(), nullable=False),
    sa.Column('entity', sa.String(length=20), nullable=False),
    sa.Column('entity_id', sa.Integer(), nullable=False),
    sa.Column('external_id', sa.String(length=80), nullable=True),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('error', sa.Text(), nullable=True),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['business_id'], ['businesses.id'], ),
    sa.ForeignKeyConstraint(['connection_id'], ['accounting_connections.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_accounting_exports_business_id'), 'accounting_exports', ['business_id'], unique=False)
    op.create_index(op.f('ix_accounting_exports_connection_id'), 'accounting_exports', ['connection_id'], unique=False)
    op.create_index(op.f('ix_accounting_exports_entity_id'), 'accounting_exports', ['entity_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_accounting_exports_entity_id'), table_name='accounting_exports')
    op.drop_index(op.f('ix_accounting_exports_connection_id'), table_name='accounting_exports')
    op.drop_index(op.f('ix_accounting_exports_business_id'), table_name='accounting_exports')
    op.drop_table('accounting_exports')
    op.drop_index(op.f('ix_accounting_connections_external_org_id'), table_name='accounting_connections')
    op.drop_index(op.f('ix_accounting_connections_business_id'), table_name='accounting_connections')
    op.drop_table('accounting_connections')
