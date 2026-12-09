import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("notifications", sa.Column("in_app", sa.Boolean(), nullable=False, server_default=sa.true()))
    op.add_column("notifications", sa.Column("digest_due_at", sa.DateTime(timezone=True)))
    op.add_column("notifications", sa.Column("digested_at", sa.DateTime(timezone=True)))
    op.create_index("ix_notifications_digest_due", "notifications", ["digest_due_at"])


def downgrade() -> None:
    op.drop_index("ix_notifications_digest_due", table_name="notifications")
    for column in ("digested_at", "digest_due_at", "in_app"):
        op.drop_column("notifications", column)
