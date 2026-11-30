import importlib.util
import pathlib
import tempfile
import unittest
from unittest.mock import patch
import hashlib
spec=importlib.util.spec_from_file_location("verifier",pathlib.Path(__file__).with_name("verify-android-package.py"))
mod=importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
class VerifyTest(unittest.TestCase):
    def test_signature_identity_and_hash(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/"test.apk"
            p.write_bytes(b"synthetic bytes")
            h=hashlib.sha256(p.read_bytes()).hexdigest()
            signer="a"*64
            sig="Verified using v2 scheme (APK Signature Scheme v2): true\nSigner #1 certificate SHA-256 digest: "+signer+"\n"
            badge="package: name='ug.co.cornhill.school' versionCode='1'\nnative-code: 'arm64-v8a'\n"
            with patch.object(mod,"run",side_effect=[sig,badge]):
                self.assertFalse(mod.verify(p,p.parent,h,signer)["installAllowed"])
            for results in [[sig.replace(signer,"b"*64),badge],[sig.replace(": true",": false"),badge],[sig,badge.replace("ug.co.cornhill.school","ug.co.cornhill.school.validation")],[sig,badge.replace("arm64-v8a","x86")]]:
                with patch.object(mod,"run",side_effect=results):
                    with self.assertRaises(ValueError): mod.verify(p,p.parent,h,signer)
            with patch.object(mod,"run") as run:
                with self.assertRaises(ValueError): mod.verify(p,p.parent,"b"*64,signer)
                run.assert_not_called()
if __name__=="__main__": unittest.main()
