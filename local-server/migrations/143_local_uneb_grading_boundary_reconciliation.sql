-- Additive correction: align the P.4-P.7 database grade bands with the
-- approved report-card UNEB reference. Historical report-card snapshots
-- remain unchanged; only future report generation uses the reconciled bands.

BEGIN;

SET LOCAL search_path = pg_catalog;

DELETE FROM cornhill_school.academic_grade_bands
WHERE scheme_code = 'upper_primary_uneb';

INSERT INTO cornhill_school.academic_grade_bands
  (scheme_code, subject_id, grade_code, min_percent, max_percent, grade_point)
SELECT 'upper_primary_uneb', subject.id, bands.grade_code,
       bands.min_percent, bands.max_percent, bands.grade_point
FROM cornhill_school.subjects subject
JOIN (VALUES ('ENGLISH'), ('MATHEMATICS'), ('SCIENCE'), ('SOCIAL_STUDIES'))
  AS core(subject_code) ON core.subject_code = subject.subject_code
CROSS JOIN (VALUES
  ('D1', 90.00::numeric, 100.00::numeric, 1::smallint),
  ('D2', 80.00::numeric, 89.99::numeric, 2::smallint),
  ('C3', 75.00::numeric, 79.99::numeric, 3::smallint),
  ('C4', 70.00::numeric, 74.99::numeric, 4::smallint),
  ('C5', 60.00::numeric, 69.99::numeric, 5::smallint),
  ('C6', 50.00::numeric, 59.99::numeric, 6::smallint),
  ('P7', 45.00::numeric, 49.99::numeric, 7::smallint),
  ('P8', 40.00::numeric, 44.99::numeric, 8::smallint),
  ('F9', 0.00::numeric, 39.99::numeric, 9::smallint)
) AS bands(grade_code, min_percent, max_percent, grade_point)
ON CONFLICT (scheme_code, grade_code, subject_id) DO UPDATE
SET min_percent = EXCLUDED.min_percent,
    max_percent = EXCLUDED.max_percent,
    grade_point = EXCLUDED.grade_point;

COMMIT;
