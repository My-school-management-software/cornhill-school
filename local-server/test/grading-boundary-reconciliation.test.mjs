import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { APPROVED_UNEB_GRADING_REFERENCE, validateReportPolicy } from "../src/security/report-card-settings-policy.mjs";

test("approved UNEB reference has exact one-grade coverage across all percentages",()=>{
  for(let percent=0;percent<=100;percent++){
    assert.equal(APPROVED_UNEB_GRADING_REFERENCE.filter(grade=>percent>=grade.min&&percent<=grade.max).length,1);
  }
  assert.deepEqual(APPROVED_UNEB_GRADING_REFERENCE.map(({grade,min,max})=>[grade,min,max]),[
    ["D1",90,100],["D2",80,89],["C3",75,79],["C4",70,74],
    ["C5",60,69],["C6",50,59],["P7",45,49],["P8",40,44],["F9",0,39]
  ]);
});

test("P.4-P.7 migration reconciles approved UNEB bands additively",async()=>{
  const migration=await readFile(new URL("../migrations/143_local_uneb_grading_boundary_reconciliation.sql",import.meta.url),"utf8");
  for(const [grade,min,max] of [
    ["D1","90.00","100.00"],["D2","80.00","89.99"],["C3","75.00","79.99"],
    ["C4","70.00","74.99"],["C5","60.00","69.99"],["C6","50.00","59.99"],
    ["P7","45.00","49.99"],["P8","40.00","44.99"],["F9","0.00","39.99"]
  ]){
    assert.match(migration,new RegExp(`\\('${grade}', ${min}::numeric, ${max}::numeric`));
  }
  assert.match(migration,/DELETE FROM cornhill_school\.academic_grade_bands/);
});

test("report-card policy retains nursery and primary sections with explicit settings",()=>{
  assert.equal(validateReportPolicy({
    sections:{
      nursery:{template:"01",fontSize:"12",spacing:"standard",frame:"classic",commentStyle:"colour",signatures:"class_head"},
      lower:{template:"01",fontSize:"12",spacing:"standard",frame:"classic",commentStyle:"standard",signatures:"class_head"},
      upper:{template:"01",fontSize:"12",spacing:"standard",frame:"classic",commentStyle:"standard",signatures:"head"}
    }
  }).sections.nursery.commentStyle,"colour");
});
