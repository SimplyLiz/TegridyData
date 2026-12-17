# Research question

[← README](../../README.md)

> **Does well-structured knowledge narrow the performance gap between small and large language models?**

This is a project for after the prototype. **There are no results yet.**

## The idea
In ordinary document search, the model has to read, distinguish scopes, notice conflicts and write an answer, all in one step. TegridyData is meant to do part of this in advance, so that statements, evidence and conflicts are already checked when a question comes in.

**Hypothesis:** small models benefit more than large ones, because these are the steps they find harder.

If that is true, demanding company knowledge could more often be handled on your own hardware, at lower cost and without sharing data.

## Study design
Each model answers the same questions in three variants:

| Variant | The model receives |
|---|---|
| A | all documents |
| B | the passages found by search |
| C | the passages found by search, plus statements, opposing passages and their state |

The key question is not whether C beats B, but **whether the gap between the small and the large model shrinks from B to C**.

We would measure correct answers, detected and invented conflicts, correct refusals to answer, supported citations, and cost and time, including the import.

## What could distort the result
- **Who prepares the knowledge?** If a large model does it, its ability is already built into C. This calls for two separate experiments: one where the same model prepares the knowledge for all, and one where each model prepares its own.
- **More context instead of better structure:** B and C get the same token limit.
- **Ceiling effect:** if the large model solves almost everything, the gap shrinks by itself. Harder cases are needed.
- **Too few cases:** 60 questions are not enough. The study needs more cases, several runs, a document collection we did not write, and an independent judge.

## What would refute the hypothesis
The gap stays the same or grows in C, or it only shrinks because the large model gets worse. That would be a useful result too.

## What already exists
Swappable models, test cases with evidence, and the benchmark setup for A, B and the knowledge-layer variants (`experiments/variants/`). First exploratory runs with the local model only are in the [benchmarks](benchmarks.md#answers-with-the-knowledge-layer). Still missing are a larger test set, an independent judge and runs with more models.
