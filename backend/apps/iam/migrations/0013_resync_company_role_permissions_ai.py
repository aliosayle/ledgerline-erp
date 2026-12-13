"""Grant the new ai.suggestion.* permissions (apps.ai) onto every already-existing company's
default-named roles, additively.

Unlike GlobalRole (0004/0005/0009/0012), a company Role's `permissions` JSONField is freely
editable per-company via iam.role.manage (apps.iam.views.RoleViewSet) -- a company may have
deliberately removed a default permission from one of its own roles. So this is a union merge,
never a full overwrite of DEFAULT_ROLES' current bundle onto existing rows: it only adds the
specific permissions newly introduced by this change, exactly where apps.iam.permissions_catalog
grants them in source today (ai.suggestion.view via VIEW_ALL on every role built on it;
ai.suggestion.use/.review added only to ACCOUNTANT and up). New companies get all of this for
free from DEFAULT_ROLES in setup_company.setup(); this migration only catches up companies that
existed before apps.ai did."""
from django.db import migrations

GRANTS = {
    "Accounting Clerk": {"ai.suggestion.view"},
    "Accountant": {"ai.suggestion.view", "ai.suggestion.use", "ai.suggestion.review"},
    "Senior Accountant": {"ai.suggestion.view", "ai.suggestion.use", "ai.suggestion.review"},
    "Financial Controller": {"ai.suggestion.view", "ai.suggestion.use", "ai.suggestion.review"},
    "CFO / Finance Director": {"ai.suggestion.view", "ai.suggestion.use", "ai.suggestion.review"},
    "Auditor (read-only)": {"ai.suggestion.view"},
    "Company CEO (read-only)": {"ai.suggestion.view"},
}


def forwards(apps, schema_editor):
    Role = apps.get_model("iam", "Role")
    for name, add in GRANTS.items():
        for role in Role.objects.filter(name=name):
            merged = sorted(set(role.permissions) | add)
            if merged != role.permissions:
                role.permissions = merged
                role.save(update_fields=["permissions"])


def noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("iam", "0012_resync_global_role_permissions_v4"),
    ]
    operations = [
        migrations.RunPython(forwards, noop),
    ]
