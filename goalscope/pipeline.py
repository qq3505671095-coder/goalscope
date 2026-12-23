"""Pipeline orchestration for the GoalScope project."""

from __future__ import annotations

import unittest


def build_datasets():
    from .build import build_datasets as _build

    return _build()


def run_models():
    from .model import run_models as _models

    return _models()


def build_report_and_site():
    from .report import build_report_and_site as _report

    return _report()


def run_sql():
    from .enrich import run_sql as _sql

    return _sql()


def run_tests():
    suite = unittest.defaultTestLoader.discover("tests")
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    if not result.wasSuccessful():
        raise SystemExit(1)
    return result

