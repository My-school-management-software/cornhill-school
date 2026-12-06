const approvedGitHubHost=/^github\.com$/;
const approvedRedirectHost=/^objects\.githubusercontent\.com$/;
const digest=/^[a-f0-9]{64}$/;

const deny=()=>Object.assign(new Error("GITHUB_RELEASE_ASSET_UNTRUSTED"),{code:"GITHUB_RELEASE_ASSET_UNTRUSTED"});

export function createApprovedGitHubReleaseUrl({owner,repository,tag,asset,sha256}={}){
  if(typeof owner!=="string"||!/^[A-Za-z0-9_.-]{1,100}$/.test(owner)||
     typeof repository!=="string"||!/^[A-Za-z0-9_.-]{1,100}$/.test(repository)||
     typeof tag!=="string"||tag.length<1||tag.length>200||/[?#]/.test(tag)||
     typeof asset!=="string"||asset.length<1||asset.length>200||/[/?#]/.test(asset)||
     !digest.test(sha256??""))throw deny();
  return Object.freeze({
    url:`https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`,
    sha256
  });
}

export function validateGitHubReleaseResponse(url,response){
  if(typeof url!=="string"||!response||response.redirected!==false||response.url&&response.url!==url||
     response.status!==200||typeof response.headers?.get!=="function"||
     response.headers.get("content-type")?.startsWith("text/html"))throw deny();
  let parsed;
  try{parsed=new URL(url);}catch{throw deny();}
  if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.port||parsed.search||parsed.hash||
     !approvedGitHubHost.test(parsed.hostname))throw deny();
  return true;
}

export function validateGitHubReleaseRedirect(from,to){
  let source,target;
  try{source=new URL(from);target=new URL(to);}catch{throw deny();}
  if(source.protocol!=="https:"||target.protocol!=="https:"||
     source.hostname!=="github.com"||!approvedRedirectHost.test(target.hostname)||
     source.username||source.password||target.username||target.password||
     source.port||target.port||target.search||target.hash)throw deny();
  return true;
}
