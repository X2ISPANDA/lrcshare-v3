-- ============================================================================
-- LrcShare identity schema 全量导出函数（账号库灾备配套）
-- 在 Supabase SQL Editor 运行一次即可，之后 db-dump.mjs 会通过 RPC 调用它，
-- 输出追加到 dump.schema，供 db-restore.mjs --schema 重建 identity。
-- 只导出 identity schema；schema 不存在时返回占位注释（生产迁移前兼容）。
-- 授权口径与 sql/32 一致：浏览器角色全收，按实际 acl 回放 service_role 等授权。
-- ============================================================================

CREATE OR REPLACE FUNCTION public.export_identity_schema()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  ddl text := '';
  r record;
  col record;
  pk_cols text;
BEGIN
  IF to_regnamespace('identity') IS NULL THEN
    RETURN '-- identity schema not present' || E'\n';
  END IF;

  ddl := ddl || '-- =========================================================' || E'\n';
  ddl := ddl || '-- LrcShare identity schema export' || E'\n';
  ddl := ddl || '-- Generated at: ' || now() || E'\n';
  ddl := ddl || '-- =========================================================' || E'\n\n';
  ddl := ddl || 'SET check_function_bodies = false;' || E'\n\n';
  ddl := ddl || 'CREATE SCHEMA IF NOT EXISTS identity;' || E'\n';

  -- ── 1. schema 授权：先收浏览器角色，再按实际 acl 回放 ─────
  ddl := ddl || 'REVOKE ALL ON SCHEMA identity FROM PUBLIC, anon, authenticated;' || E'\n';
  FOR r IN
    SELECT (aclexplode(nspacl)).grantee AS grantee,
           (aclexplode(nspacl)).privilege_type AS priv
    FROM pg_namespace
    WHERE nspname = 'identity'
  LOOP
    CONTINUE WHEN r.grantee = 0;
    CONTINUE WHEN r.grantee = (SELECT oid FROM pg_roles WHERE rolname = current_user);
    ddl := ddl || format('GRANT %s ON SCHEMA identity TO %I;', r.priv, pg_get_userbyid(r.grantee)) || E'\n';
  END LOOP;
  ddl := ddl || E'\n';

  -- ── 2. 序列 ──────────────────────────────────────────────
  ddl := ddl || '-- Sequences' || E'\n';
  FOR r IN
    SELECT c.relname AS seq_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'identity' AND c.relkind = 'S'
    ORDER BY c.relname
  LOOP
    ddl := ddl || format('CREATE SEQUENCE identity.%I;', r.seq_name) || E'\n';
  END LOOP;
  ddl := ddl || 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA identity TO service_role;' || E'\n\n';

  -- ── 3. 表结构 ────────────────────────────────────────────
  ddl := ddl || '-- Tables' || E'\n';
  FOR r IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'identity' AND c.relkind = 'r'
    ORDER BY c.relname
  LOOP
    ddl := ddl || 'CREATE TABLE identity.' || quote_ident(r.table_name) || ' (' || E'\n';

    FOR col IN
      SELECT
        a.attname AS column_name,
        format_type(a.atttypid, a.atttypmod) AS data_type,
        a.attnotnull AS not_null,
        a.attgenerated AS generated,
        pg_get_expr(ad.adbin, ad.adrelid) AS default_expr
      FROM pg_attribute a
      LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
      WHERE a.attrelid = (SELECT oid FROM pg_class WHERE relname = r.table_name AND relnamespace = 'identity'::regnamespace)
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY a.attnum
    LOOP
      ddl := ddl || '  ' || quote_ident(col.column_name) || ' ' || col.data_type;
      IF col.generated = 's' THEN
        ddl := ddl || ' GENERATED ALWAYS AS (' || col.default_expr || ') STORED';
      ELSIF col.default_expr IS NOT NULL THEN
        ddl := ddl || ' DEFAULT ' || col.default_expr;
      END IF;
      IF col.not_null THEN
        ddl := ddl || ' NOT NULL';
      END IF;
      ddl := ddl || ',' || E'\n';
    END LOOP;

    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY x.n)
      INTO pk_cols
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS x(attnum, n) ON true
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = x.attnum
    WHERE con.contype = 'p'
      AND c.relname = r.table_name
      AND c.relnamespace = 'identity'::regnamespace;

    IF pk_cols IS NOT NULL THEN
      ddl := ddl || '  PRIMARY KEY (' || pk_cols || ')' || E'\n';
    ELSE
      ddl := rtrim(ddl, E',\n') || E'\n';
    END IF;

    ddl := ddl || ');' || E'\n\n';
  END LOOP;

  -- ── 4. 约束（外键 / 唯一 / 检查，非主键）──────────────────
  ddl := ddl || '-- Constraints (FK / Unique / Check)' || E'\n';
  FOR r IN
    SELECT
      c.relname AS table_name,
      con.conname AS constraint_name,
      pg_get_constraintdef(con.oid) AS def
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'identity'
      AND con.contype IN ('f', 'u', 'c')
      AND con.conname NOT LIKE 'pg_%'
    ORDER BY c.relname, con.contype, con.conname
  LOOP
    ddl := ddl || format('ALTER TABLE identity.%I ADD CONSTRAINT %I %s;',
      r.table_name, r.constraint_name, r.def) || E'\n';
  END LOOP;
  ddl := ddl || E'\n';

  -- ── 5. 索引 ──────────────────────────────────────────────
  ddl := ddl || '-- Indexes' || E'\n';
  FOR r IN
    SELECT pg_get_indexdef(idx.oid) AS def
    FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'identity'
      AND NOT i.indisprimary
      AND NOT i.indisunique
      AND idx.relname NOT LIKE 'pg_%'
    ORDER BY c.relname, idx.relname
  LOOP
    ddl := ddl || r.def || ';' || E'\n';
  END LOOP;
  ddl := ddl || E'\n';

  -- ── 6. 表授权：先收浏览器角色，再按实际 acl 回放 ──────────
  ddl := ddl || '-- Table grants' || E'\n';
  FOR r IN
    SELECT c.relname AS table_name, c.relacl AS acl
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'identity' AND c.relkind = 'r'
    ORDER BY c.relname
  LOOP
    ddl := ddl || format('REVOKE ALL ON TABLE identity.%I FROM PUBLIC, anon, authenticated;', r.table_name) || E'\n';
    IF r.acl IS NOT NULL THEN
      FOR col IN
        SELECT (aclexplode(r.acl)).grantee AS grantee,
               (aclexplode(r.acl)).privilege_type AS priv,
               (aclexplode(r.acl)).is_grantable AS grantable
      LOOP
        CONTINUE WHEN col.grantee = 0;
        CONTINUE WHEN col.grantee = (SELECT oid FROM pg_roles WHERE rolname = current_user);
        ddl := ddl || format('GRANT %s ON TABLE identity.%I TO %I%s;',
          col.priv, r.table_name, pg_get_userbyid(col.grantee),
          CASE WHEN col.grantable THEN ' WITH GRANT OPTION' ELSE '' END) || E'\n';
      END LOOP;
    END IF;
  END LOOP;
  ddl := ddl || E'\n';

  -- ── 7. 函数 ──────────────────────────────────────────────
  ddl := ddl || '-- Functions' || E'\n';
  FOR r IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'identity'
      AND p.oid NOT IN (SELECT objid FROM pg_depend WHERE deptype = 'e')
    ORDER BY p.proname, p.oid
  LOOP
    BEGIN
      ddl := ddl || pg_get_functiondef(r.oid) || ';' || E'\n\n';
    EXCEPTION WHEN OTHERS THEN
      ddl := ddl || '-- WARNING: could not dump identity function' || E'\n\n';
    END;
  END LOOP;

  -- ── 8. RLS ───────────────────────────────────────────────
  ddl := ddl || '-- Row Level Security' || E'\n';
  FOR r IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'identity' AND c.relkind = 'r' AND c.relrowsecurity
    ORDER BY c.relname
  LOOP
    ddl := ddl || format('ALTER TABLE identity.%I ENABLE ROW LEVEL SECURITY;', r.table_name) || E'\n';
  END LOOP;
  FOR r IN
    SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'identity'
    ORDER BY tablename, policyname
  LOOP
    ddl := ddl || format('CREATE POLICY %I ON identity.%I', r.policyname, r.tablename);
    IF r.permissive = 'PERMISSIVE' THEN
      ddl := ddl || ' AS PERMISSIVE';
    ELSE
      ddl := ddl || ' AS RESTRICTIVE';
    END IF;
    ddl := ddl || ' FOR ' || r.cmd;
    IF r.roles IS NOT NULL AND array_length(r.roles, 1) > 0 THEN
      ddl := ddl || ' TO ' || array_to_string(r.roles, ', ');
    END IF;
    IF r.qual IS NOT NULL THEN
      ddl := ddl || ' USING (' || r.qual || ')';
    END IF;
    IF r.with_check IS NOT NULL THEN
      ddl := ddl || ' WITH CHECK (' || r.with_check || ')';
    END IF;
    ddl := ddl || ';' || E'\n';
  END LOOP;
  ddl := ddl || E'\n';

  -- ── 9. 触发器 ────────────────────────────────────────────
  ddl := ddl || '-- Triggers' || E'\n';
  FOR r IN
    SELECT pg_get_triggerdef(t.oid) AS def
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'identity'
      AND NOT t.tgisinternal
    ORDER BY c.relname, t.tgname
  LOOP
    ddl := ddl || r.def || ';' || E'\n';
  END LOOP;

  RETURN ddl;
END;
$$;

-- 权限收口：与 export_schema 同口径，仅服务端可调用
REVOKE ALL ON FUNCTION public.export_identity_schema() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_identity_schema() TO service_role;
