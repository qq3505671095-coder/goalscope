import argparse
import sys

from .download import download_all


def build_parser():
    parser = argparse.ArgumentParser(prog="goalscope", description="GoalScope football analytics pipeline")
    sub = parser.add_subparsers(dest="command", required=True)

    dl = sub.add_parser("download", help="download StatsBomb open data for configured competitions")
    dl.add_argument("--only", help="only download one competition key, e.g. euro2024")
    dl.add_argument("--workers", type=int, default=4, help="parallel download workers")
    dl.add_argument("--skip-360", action="store_true", help="skip 360 freeze-frame files")

    sub.add_parser("build", help="build processed datasets from downloaded raw data")
    sub.add_parser("model", help="train and evaluate xG models")
    sub.add_parser("sql", help="run DuckDB SQL checks over the processed marts")
    sub.add_parser("report", help="build the static site and Chinese report")
    sub.add_parser("all", help="build, model, report and test")
    sub.add_parser("status", help="show raw data download status")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    if args.command == "download":
        return download_all(only=args.only, workers=args.workers, skip_360=args.skip_360)
    if args.command == "status":
        return download_all(only=None, workers=0, skip_360=False, dry_run=True)
    if args.command in {"build", "model", "sql", "report", "all"}:
        from . import pipeline

        if args.command in {"build", "all"}:
            pipeline.build_datasets()
        if args.command in {"model", "all"}:
            pipeline.run_models()
        if args.command in {"sql", "all"}:
            pipeline.run_sql()
        if args.command in {"report", "all"}:
            pipeline.build_report_and_site()
        if args.command == "all":
            pipeline.run_tests()
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main() or 0)

