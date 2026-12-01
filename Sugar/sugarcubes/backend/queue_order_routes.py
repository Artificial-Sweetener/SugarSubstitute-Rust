#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
#
#    This program is free software: you can redistribute it and/or modify
#    it under the terms of the GNU Affero General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
#
#    This program is distributed in the hope that it will be useful,
#    but WITHOUT ANY WARRANTY; without even the implied warranty of
#    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
#    GNU Affero General Public License for more details.
#
#    You should have received a copy of the GNU Affero General Public License
#    along with this program.  If not, see <https://www.gnu.org/licenses/>.
"""Let a person change the order in which ComfyUI's waiting jobs run."""

from __future__ import annotations

from typing import Any

from ..comfy.server_queue import optional_prompt_queue
from ..comfy.installed_runtime import installed_prompt_server_instance
from .native_waiting_queue import reorder_waiting_jobs
from .responses import BackendError, json_error_from_exception, json_success
from .validation import parse_json_body

_MAX_NAMED_JOBS = 10_000


def _comfy_queue() -> object:
    """Find the running ComfyUI's queue, which only its server module can name."""

    instance = installed_prompt_server_instance()
    queue: object = optional_prompt_queue(instance)
    if queue is None:
        raise BackendError("ComfyUI's queue is unavailable", status=503)
    return queue


async def reorder_queue_route(request: Any) -> Any:
    """Run the waiting jobs named in ``order`` in that order, soonest first."""

    try:
        body = await parse_json_body(request)
        order = body.get("order")
        if (
            not isinstance(order, list)
            or len(order) > _MAX_NAMED_JOBS
            or not all(isinstance(job, str) and job for job in order)
        ):
            raise BackendError("'order' must be a list of job identifiers", status=400)
        return json_success({"order": reorder_waiting_jobs(_comfy_queue(), order)})
    except BackendError as error:
        return json_error_from_exception(error)


__all__ = ["reorder_queue_route"]
