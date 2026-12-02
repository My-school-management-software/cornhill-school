import {sign} from "node:crypto";

// Ephemeral issuer used by the disposable relay tests. No operator credential handling.
export function syntheticRelayToken({actor,key,issuer,audience,now=Date.now(),lifetime=90}){
  const issued=Math.floor(now/1000);
  const encode=data=>Buffer.from(JSON.stringify(data)).toString("base64url");
  const wire=encode({alg:"ES256",typ:"JWT"})+"."+encode({
    iss:issuer,aud:audience,sub:actor,scope:"relay:synthetic",iat:issued,nbf:issued,exp:issued+lifetime
  });
  return wire+"."+sign("sha256",Buffer.from(wire),{key,dsaEncoding:"ieee-p1363"}).toString("base64url");
}
