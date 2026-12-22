--------------------------- MODULE ImportClaimRules ---------------------------
(***************************************************************************)
(* The rules TLC checks on ImportClaim, the model of the ImportAnalytics *)
(* claim and replay. Every configuration names its rules from here.      *)
(***************************************************************************)
EXTENDS ImportClaimReplay

(* No call is running: every call is yet to start, has returned, or died.*)
Quiet == \A c \in Calls : pc[c] \in {"idle", "end", "crashed"}

(* At most one call is about to write the website's analytics with no    *)
(* claim check before the write: delete uncommitted rows, store raw rows,*)
(* clear or store statistics.                                            *)
Writing == {"discard", "clear", "write", "store"}

OneWriter ==
  \A c, d \in Calls :
    pc[c] \in Writing /\ pc[d] \in Writing => c = d

(* Each day of the history is named as counted at most once, and the row *)
(* never loses a day it named: a later call neither replays a counted day*)
(* nor adds its totals twice.                                            *)
CountedOnce ==
  \A d \in DaySet : namings[d] <= 1 /\ (namings[d] = 1 <=> d \in named)

(* Once no call runs, the raw rows of a counted day come from one replay:*)
(* a resume never discards a counted day's rows (replay.ts:261-268).     *)
StoredOnce ==
  Quiet => \A d \in named : Cardinality(raw[d]) <= 1

(* Once no call runs, a day the row names has its statistics and its raw *)
(* rows stored, and an import that says done names every day.            *)
NothingLost ==
  Quiet => /\ \A d \in named : stats[d] # None /\ raw[d] # {}
           /\ row = "done" => named = DaySet

(* A completed import stays done.                                        *)
DoneStaysDone == everDone => row = "done"

(* A call whose import-row insert or fenced resume failed only answers   *)
(* (import.ts:351-364, 312-336).                                         *)
LoserWritesNothing ==
  \A c \in Calls :
    lost[c] => pc[c] \in {"readBack", "releaseSkip", "releaseFound", "releaseErr",
                         "end", "crashed"}

(* A call that met no storage failure answers imported, in_progress or   *)
(* skipped.                                                              *)
CallsAnswer ==
  \A c \in Calls :
    pc[c] = "end" /\ ~failed[c] => answer[c] \in {"imported", "in_progress", "skipped"}

=============================================================================
