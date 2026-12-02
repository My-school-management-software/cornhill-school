import {createPublicKey,verify} from "node:crypto";

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deny=()=>new Error("Relay gateway credential denied.");
function unpack(value,maxLength){
  if(typeof value!=="string"||!value.length||value.length>maxLength||!/^[A-Za-z0-9_-]+$/.test(value))throw deny();
  const decoded=Buffer.from(value,"base64url");
  if(decoded.toString("base64url")!==value)throw deny();
  return decoded;
}
function object(value){
  const parsed=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(value));
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw deny();
  return parsed;
}

export function createRelayGatewayAuthorization({issuer,audience,publicKey,clock=Date.now}={}){
  const url=new URL(issuer);
  if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||
     url.href!==issuer||typeof audience!=="string"||!/^[a-zA-Z0-9:._-]{8,128}$/.test(audience))throw deny();
  const key=createPublicKey({key:unpack(publicKey,122),type:"spki",format:"der"});
  if(key.asymmetricKeyType!=="ec"||key.asymmetricKeyDetails?.namedCurve!=="prime256v1")throw deny();
  return Object.freeze({
    authenticate(header){
      if(typeof header!=="string"||header.length>4096||!header.startsWith("Bearer "))throw deny();
      const [head,body,proof,...extra]=header.slice(7).split(".");
      if(extra.length)throw deny();
      const fields=object(unpack(head,512)),claims=object(unpack(body,3000));
      const signature=unpack(proof,86);
      if(fields.alg!=="ES256"||fields.typ!=="JWT"||Object.keys(fields).length!==2||
         signature.length!==64||!verify("sha256",Buffer.from(head+"."+body),{key,dsaEncoding:"ieee-p1363"},signature))throw deny();
      const now=Math.floor(clock()/1000);
      if(!Number.isSafeInteger(now)||claims.iss!==issuer||claims.aud!==audience||!uuid.test(claims.sub??"")||
         claims.scope!=="relay:synthetic"||!Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.nbf)||
         !Number.isSafeInteger(claims.exp)||claims.iat>now||claims.nbf<claims.iat||claims.nbf>now||
         claims.exp<=now||claims.exp-claims.iat>120)throw deny();
      return claims.sub;
    }
  });
}
