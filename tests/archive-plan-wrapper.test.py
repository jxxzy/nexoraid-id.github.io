import pathlib,unittest,subprocess,shutil
ROOT=pathlib.Path(__file__).resolve().parents[1]
def _bash():
    for candidate in (r"C:\Program Files\Git\bin\bash.exe", r"C:\Program Files (x86)\Git\bin\bash.exe"):
        if pathlib.Path(candidate).exists():
            return candidate
    return shutil.which("bash") or "bash"
class ArchivePlanTests(unittest.TestCase):
    def test_owner_wrapper_syntax_and_explicit_target_only_apply(self):
        file=ROOT/"v4/scripts/codespaces-archive-plan.sh"
        subprocess.run([_bash(),"-n",str(file)],check=True)
        s=file.read_text()
        for marker in ("ARCHIVE-READY","--orders 5 --claims 2",".opening_amount=0","--reuse-prepared","--print-live-target","PRIVATE-REVIEW.json","--resume","Resuming previously confirmed private archive plan"):
            self.assertIn(marker,s)
        for marker in ("--prepare-opening","PREPARE-ZERO-OPENING","--opening-at","CUTOVER-EVIDENCE.json","OPENING-AT"):
            self.assertIn(marker,s)
        self.assertIn("--verify-opening --opening-at",s)
        self.assertIn("EXISTING ZERO OPENING REVERIFIED",s)
        self.assertIn("--upgrade-prepared",s)
        self.assertIn("UPGRADE-PREPARED-$latest",s)
        self.assertIn('EXTRA=(--upgrade-prepared "$prior")',s)
        self.assertIn('"$WORK"/reverified.*/CUTOVER-EVIDENCE.json',s)
        self.assertIn("n>prior_schema",s)
        self.assertIn('"$latest" == 34',s)
        self.assertIn("prior_schema < latest",s)
        self.assertEqual(s.count("--prepare-target"),1)
        self.assertNotIn("--prepare-target --verify-opening",s)
        self.assertLess(s.index('[[ "$answer" == PREPARE-ZERO-OPENING ]]'),s.index("--prepare-target"))
        for forbidden in ("gh workflow run","gh secret set","gh variable set","d1 delete","migrations apply","--force"):
            self.assertNotIn(forbidden,s)
if __name__=="__main__":unittest.main()
