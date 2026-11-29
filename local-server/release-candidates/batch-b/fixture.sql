-- Isolated CI schema; never connects to the real school.
CREATE SCHEMA cornhill_auth;
CREATE TABLE cornhill_auth.staff_accounts(id uuid PRIMARY KEY,account_status text NOT NULL);
CREATE TABLE cornhill_auth.staff_role_assignments(staff_account_id uuid NOT NULL REFERENCES cornhill_auth.staff_accounts(id),role_code text NOT NULL,PRIMARY KEY(staff_account_id,role_code));
CREATE TABLE cornhill_auth.staff_role_permissions(role_code text NOT NULL,permission_code text NOT NULL,PRIMARY KEY(role_code,permission_code));
INSERT INTO cornhill_auth.staff_accounts VALUES
 ('00000000-0000-4000-8000-000000000001','active'),
 ('00000000-0000-4000-8000-000000000002','active'),
 ('00000000-0000-4000-8000-000000000003','active'),
 ('00000000-0000-4000-8000-000000000004','suspended');
INSERT INTO cornhill_auth.staff_role_assignments VALUES ('00000000-0000-4000-8000-000000000002','director'),('00000000-0000-4000-8000-000000000003','teacher');
INSERT INTO cornhill_auth.staff_role_permissions VALUES ('director','staff.accounts_manage');
CREATE ROLE chs_review_untrusted NOLOGIN;
