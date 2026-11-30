-- Disposable CI only: model the already existing V142 journal shape.
-- Not numbered migrations, and not applied to the working school database.
CREATE TABLE cornhill_school.offline_mark_sync_batches(
 batch_id uuid PRIMARY KEY,staff_id uuid NOT NULL REFERENCES cornhill_auth.staff_accounts(id) ON DELETE RESTRICT,
 assessment_id uuid NOT NULL,class_id uuid NOT NULL,payload_sha256 text NOT NULL CHECK(payload_sha256~'^[a-f0-9]{64}$'),
 applied_count integer NOT NULL CHECK(applied_count BETWEEN 1 AND 100),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(assessment_id,class_id) REFERENCES cornhill_school.assessments(id,class_id) ON DELETE RESTRICT);
CREATE TABLE cornhill_school.offline_mark_sync_operations(
 operation_id uuid PRIMARY KEY,batch_id uuid NOT NULL REFERENCES cornhill_school.offline_mark_sync_batches(batch_id) ON DELETE RESTRICT,
 learner_id uuid NOT NULL REFERENCES cornhill_school.learners(id) ON DELETE RESTRICT,
 subject_id uuid NOT NULL REFERENCES cornhill_school.subjects(id) ON DELETE RESTRICT,UNIQUE(batch_id,learner_id,subject_id));
REVOKE ALL ON cornhill_school.offline_mark_sync_batches,cornhill_school.offline_mark_sync_operations FROM PUBLIC;
GRANT SELECT,INSERT ON cornhill_school.offline_mark_sync_batches,cornhill_school.offline_mark_sync_operations TO cornhill_auth_runtime;
-- Explicitly synthetic scope function: the older GitHub baseline does not
-- contain the newer installed scope function. Actual local function acceptance remains required.
CREATE FUNCTION cornhill_auth.staff_marks_scope(p_staff uuid,p_class uuid)
RETURNS TABLE(class_teacher boolean,subjects uuid[]) LANGUAGE sql STABLE
SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM cornhill_auth.staff_class_assignments
 WHERE staff_account_id=p_staff AND class_id=p_class AND is_active AND assignment_type='class_teacher'),ARRAY[]::uuid[]
$$;
REVOKE ALL ON FUNCTION cornhill_auth.staff_marks_scope(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cornhill_auth.staff_marks_scope(uuid,uuid) TO cornhill_auth_runtime;
