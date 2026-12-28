--------------------------- MODULE ImportClaimReplay ---------------------------
(***************************************************************************)
(* The replay of ImportClaim: the discard, the raw writes and the day    *)
(* commit, the import row's last writes, the crashes, and the next-state *)
(* relation.                                                             *)
(***************************************************************************)
EXTENDS ImportClaim

(* ------------------------------ replaying ------------------------------*)

(* Days are named in order, so the ones a call knows end at their newest.*)
Newest(days) == IF days = {} THEN 0 ELSE CHOOSE d \in days : \A e \in days : e <= d

(* discardUncommitted deletes the import's raw rows on every day the row *)
(* did not name, after an isHeld() check that throws once it is false    *)
(* (replay.ts:382, 288-319).                                             *)
Discard(c) ==
  /\ pc[c] = "discard"
  /\ IF holds[c]
     THEN /\ raw' = [d \in DaySet |-> IF d \in counted[c] THEN raw[d] ELSE {}]
          /\ Go(c, "recheck")
     ELSE Go(c, "markFailed") /\ UNCHANGED raw
  /\ UNCHANGED <<claim, row, named, namings, stats, everDone, holds, seen,
                 moved, resuming, counted, day, answer, failed, failures,
                 crashes, lost, fence, fenceOf>>

(* It reads the import row again and throws once another call replaced   *)
(* its fence (replay.ts:321, claim.ts:61-64).                            *)
Recheck(c) ==
  /\ pc[c] = "recheck"
  /\ Go(c, IF Fenced(c) THEN "clear" ELSE "markFailed")
  /\ UNCHANGED <<claim, holds, seen, moved, answer>>
  /\ Frozen

(* then deletes the import's statistics after the newest day the row     *)
(* named (replay.ts:322-326).                                            *)
Clear(c) ==
  /\ pc[c] = "clear"
  /\ stats' = [d \in DaySet |->
                  IF d > Newest(counted[c]) THEN None ELSE stats[d]]
  /\ day' = [day EXCEPT ![c] = NextDay(1, counted[c])]
  /\ Go(c, "check")
  /\ UNCHANGED <<claim, row, named, namings, raw, everDone, holds, seen, moved,
                 resuming, counted, answer, failed, failures, crashes, lost,
                 fence, fenceOf>>

(* The replay checks isHeld() before each batch and each chunk it        *)
(* stores, and throws once it is false (replay.ts:145, 268, 125-128).    *)
(* With no day left, the replay returns.                                 *)
Check(c) ==
  /\ pc[c] = "check"
  /\ Go(c, IF day[c] > Days THEN "markDone"
           ELSE IF holds[c] THEN "write" ELSE "markFailed")
  /\ UNCHANGED <<claim, holds, seen, moved, answer>>
  /\ Frozen

(* replayVisitor counts the batches through ingestPreparedBatch and      *)
(* holds the statistics in memory (replay.ts:149-160). The batches that  *)
(* join a session stored before the day are written at once; the         *)
(* sessions the day opened, then their events, go together at its end    *)
(* (replay.ts:250-256, 261-272).                                         *)
WriteRaw(c) ==
  /\ pc[c] = "write"
  /\ raw' = [raw EXCEPT ![day[c]] = @ \cup {c}]
  /\ Go(c, "commit")
  /\ UNCHANGED <<claim, row, named, namings, stats, everDone, holds, seen,
                 moved, resuming, counted, day, answer, failed, failures,
                 crashes, lost, fence, fenceOf>>

(* commitDay reads the import row and throws once another call replaced  *)
(* its fence (replay.ts:347, claim.ts:61-64).                            *)
Commit(c) ==
  /\ pc[c] = "commit"
  /\ Go(c, IF Fenced(c) THEN "store" ELSE "markFailed")
  /\ UNCHANGED <<claim, holds, seen, moved, answer>>
  /\ Frozen

(* then stores the day's statistics under the import's origin, in the    *)
(* place of the version stored before, with no look at the claim         *)
(* (replay.ts:349-353, counts.ts:205-262).                               *)
StoreDay(c) ==
  /\ pc[c] = "store"
  /\ stats' = [stats EXCEPT ![day[c]] = c]
  /\ Go(c, "name")
  /\ UNCHANGED <<claim, row, named, namings, raw, everDone, holds, seen, moved,
                 resuming, counted, day, answer, failed, failures, crashes,
                 lost, fence, fenceOf>>

(* then names the day in the import row under the call's fence, writing  *)
(* the whole list it knows, and throws when the fence was replaced       *)
(* (replay.ts:356, claim.ts:46-58). The next day is the first one the    *)
(* call does not know as counted.                                        *)
NameDay(c) ==
  /\ pc[c] = "name"
  /\ IF Fenced(c)
     THEN LET known == counted[c] \cup {day[c]}
          IN /\ named' = known
             /\ namings' = [namings EXCEPT ![day[c]] = @ + 1]
             /\ counted' = [counted EXCEPT ![c] = known]
             /\ day' = [day EXCEPT ![c] = NextDay(day[c] + 1, known)]
             /\ NewFence(c)
             /\ Go(c, "check")
     ELSE /\ Go(c, "markFailed")
          /\ UNCHANGED <<named, namings, counted, day, fence, fenceOf>>
  /\ UNCHANGED <<claim, row, stats, raw, everDone, holds, seen, moved,
                 resuming, answer, failed, failures, crashes, lost>>

(* A raw write, the store of a day or its naming fails, and replayAll    *)
(* throws. A store that fails may have stored the day.                   *)
StorageFails(c) ==
  /\ pc[c] \in {"write", "store", "name"}
  /\ failures < MaxFailures
  /\ failures' = failures + 1
  /\ failed' = [failed EXCEPT ![c] = TRUE]
  /\ \/ UNCHANGED stats
     \/ pc[c] = "store" /\ stats' = [stats EXCEPT ![day[c]] = c]
  /\ Go(c, "markFailed")
  /\ UNCHANGED <<claim, row, named, namings, raw, everDone, holds, seen, moved,
                 resuming, counted, day, answer, crashes, lost, fence, fenceOf>>

(* The import row is set done under the call's fence (import.ts:476-482).*)
MarkDone(c) ==
  /\ pc[c] = "markDone"
  /\ IF Fenced(c)
     THEN /\ row' = "done" /\ everDone' = TRUE /\ NewFence(c)
          /\ Go(c, "release")
     ELSE Go(c, "readBack") /\ UNCHANGED <<row, everDone, fence, fenceOf>>
  /\ UNCHANGED <<claim, holds, seen, moved, resuming, counted, day, answer,
                 failed, failures, crashes, lost>>
  /\ UNCHANGED data

(* release(), its error ignored, then "imported": another call's         *)
(* ownerFinished may have deleted the claim of this done import          *)
(* (import.ts:483-484, claim.ts:185-186).                                *)
Release(c) ==
  /\ pc[c] = "release"
  /\ ReleaseApplies(c)
  /\ Finish(c, "imported")
  /\ UNCHANGED <<holds, seen>>
  /\ Frozen

(* The catch of a call whose renewal saw another token leaves the row to *)
(* the taker: release() has no token to delete, and the call answers     *)
(* "in_progress" (import.ts:486-489). Otherwise it sets the import row   *)
(* failed under its fence (import.ts:490-496).                           *)
MarkFailed(c) ==
  /\ pc[c] = "markFailed"
  /\ IF ~holds[c]
     THEN Finish(c, "in_progress") /\ UNCHANGED <<row, fence, fenceOf>>
     ELSE IF Fenced(c)
     THEN /\ row' = "failed" /\ NewFence(c)
          /\ Go(c, "releaseFailed") /\ UNCHANGED answer
     ELSE Go(c, "readBack") /\ UNCHANGED <<row, fence, fenceOf, answer>>
  /\ UNCHANGED <<claim, everDone, holds, seen, moved, resuming, counted, day,
                 failed, failures, crashes, lost>>
  /\ UNCHANGED data

(* then releases, errors ignored, and rejects (import.ts:497-501).       *)
ReleaseFailed(c) ==
  /\ pc[c] = "releaseFailed"
  /\ ReleaseApplies(c)
  /\ Finish(c, "error")
  /\ UNCHANGED <<holds, seen>>
  /\ Frozen

(* ------------------------------ crashes --------------------------------*)

(* The call's process dies: it takes no step again, and its claim row    *)
(* stays behind.                                                         *)
Crash(c) ==
  /\ pc[c] \notin {"idle", "end", "crashed"}
  /\ crashes < MaxCrashes
  /\ crashes' = crashes + 1
  /\ Go(c, "crashed")
  /\ UNCHANGED <<claim, row, everDone, holds, seen, moved, resuming, counted,
                 day, answer, failed, failures, lost, fence, fenceOf>>
  /\ UNCHANGED data

Busy ==
  \E c \in Calls :
    \/ Begin(c) \/ InsertClaim(c) \/ ReadOwner(c) \/ OwnerFinished(c)
    \/ ReleaseOwner(c) \/ Poll(c) \/ GiveUp(c) \/ TakeOver(c) \/ Renew(c)
    \/ ReadCurrent(c) \/ ReleaseSkip(c) \/ WriteRow(c) \/ ReadBack(c)
    \/ ReleaseFound(c) \/ ReleaseErr(c)
    \/ Discard(c) \/ Recheck(c) \/ Clear(c) \/ Check(c) \/ WriteRaw(c) \/ Commit(c) \/ StoreDay(c)
    \/ NameDay(c) \/ StorageFails(c) \/ MarkDone(c) \/ Release(c)
    \/ MarkFailed(c) \/ ReleaseFailed(c) \/ Crash(c)

(* Once nothing can happen, the system stays as it is. This step keeps   *)
(* /statechart from reading the end as a deadlock.                       *)
Settled == ~ENABLED Busy /\ UNCHANGED vars

Next == Busy \/ Settled

Spec == Init /\ [][Next]_vars

CallSymmetry == Permutations(Calls)

=============================================================================
