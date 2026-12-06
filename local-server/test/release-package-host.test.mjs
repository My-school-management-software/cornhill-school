import test from "node:test";
import assert from "node:assert/strict";
import { createApprovedGitHubReleaseUrl, validateGitHubReleaseRedirect, validateGitHubReleaseResponse } from "../src/github-release-package.mjs";

test("GitHub Releases URLs remain HTTPS, exact and SHA-256 identified",()=>{
  const release=createApprovedGitHubReleaseUrl({owner:"My-school-management-software",repository:"cornhill-school",
    tag:"chs-0.1.17",asset:"CHS-0.1.17-Setup.exe",sha256:"a".repeat(64)});
  assert.equal(release.url,"https://github.com/My-school-management-software/cornhill-school/releases/download/chs-0.1.17/CHS-0.1.17-Setup.exe");
  assert.throws(()=>createApprovedGitHubReleaseUrl({owner:"evil owner",repository:"repo",tag:"x",asset:"x.exe",sha256:"a".repeat(64)}));
});

test("GitHub release redirects are restricted to approved HTTPS object storage",()=>{
  const from="https://github.com/My-school-management-software/cornhill-school/releases/download/v1/pkg.exe";
  assert.equal(validateGitHubReleaseRedirect(from,"https://objects.githubusercontent.com/download/pkg.exe"),true);
  assert.throws(()=>validateGitHubReleaseRedirect(from,"http://objects.githubusercontent.com/download/pkg.exe"));
  assert.throws(()=>validateGitHubReleaseRedirect(from,"https://evil.example.com/pkg.exe"));
  assert.throws(()=>validateGitHubReleaseRedirect(from,"https://objects.githubusercontent.com/download/pkg.exe?token=x"));
});

test("GitHub release response rejects redirects and HTML pages",()=>{
  const url="https://github.com/My-school-management-software/cornhill-school/releases/download/v1/pkg.exe";
  assert.throws(()=>validateGitHubReleaseResponse(url,{redirected:true,status:200,url,headers:{get:()=>"application/octet-stream"}}));
  assert.throws(()=>validateGitHubReleaseResponse(url,{redirected:false,status:200,url,headers:{get:()=>"text/html"}}));
  assert.equal(validateGitHubReleaseResponse(url,{redirected:false,status:200,url,headers:{get:()=>"application/octet-stream"}}),true);
});
