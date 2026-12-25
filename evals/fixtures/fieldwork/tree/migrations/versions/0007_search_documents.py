"""Search index documents.

Revision ID: 0007
Revises: 0006
"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('search_documents',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('business_id', sa.Integer(), nullable=False),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('ref_id', sa.Integer(), nullable=False),
    sa.Column('reference', sa.String(length=40), nullable=True),
    sa.Column('title', sa.String(length=255), nullable=False),
    sa.Column('body', sa.Text(), nullable=False),
    sa.Column('indexed_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['business_id'], ['businesses.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('business_id', 'kind', 'ref_id', name='uq_search_documents_ref')
    )
    op.create_index(op.f('ix_search_documents_business_id'), 'search_documents', ['business_id'], unique=False)
    op.create_index(op.f('ix_search_documents_reference'), 'search_documents', ['reference'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_search_documents_reference'), table_name='search_documents')
    op.drop_index(op.f('ix_search_documents_business_id'), table_name='search_documents')
    op.drop_table('search_documents')
